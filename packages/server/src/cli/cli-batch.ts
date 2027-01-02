import {
  BatchRequest,
  goalBatchPath,
  PromptProfileId,
  batchError,
  boundedBatch,
  batchAllowed,
  DraftName,
  DraftScope,
  resolveDraft,
  ToolRef,
  type BatchOp,
  type BatchResult,
  type DraftLayers,
  type DraftTarget,
} from '@pitter/protocol'
import * as z from 'zod'
import type { CliCaller } from '../callers/cli-caller.js'
import type { teamService } from '../tasks/team-service.js'
type TeamRun = ReturnType<typeof teamService>['request']

type RequestBody = z.infer<typeof BatchRequest>
type Read = (path: string, init: RequestInit) => Promise<Response>
export type Templates = (target: DraftTarget) => Promise<DraftLayers>
const text = z
  .string()
  .min(1)
  .refine((s) => !!s.trim())
const host = text.optional()
const segment = text.refine((s) => s !== '.' && s !== '..').transform(encodeURIComponent)
const count = z.int().positive()
const limit = count.max(20).optional()
const empty = z.strictObject({})
const failure = z.object({ code: z.string(), message: z.string() })

/** Only literal routes are reachable. Neither a method nor a URL comes from the caller. */
async function lookup(
  op: BatchOp,
  request: RequestBody,
  read: Read,
  signal: AbortSignal,
  caller: CliCaller,
  templates?: Templates,
  teamRun?: TeamRun,
) {
  const { me, here } = request
  const a = op.args ?? {}
  const get = (path: string, params: Record<string, string | number | undefined | string[]> = {}) => {
    const q = new URLSearchParams()
    for (const [key, value] of Object.entries(params)) {
      if (Array.isArray(value)) for (const v of value) q.append(key, v)
      else if (value !== undefined) q.set(key, String(value))
    }
    return read(path + (q.size ? '?' + q : ''), { signal })
  }
  const denied = () =>
    Response.json({ code: 'forbidden', message: 'This lookup is unavailable to this caller.' }, { status: 403 })
  if (op.cmd.startsWith('terminal ') && teamRun && me && caller.local) {
    const current = await teamRun(caller, me, { op: 'current' })
    if (!current || !('id' in current) || current.id) return denied()
  }
  switch (op.cmd) {
    case 'host list':
      empty.parse(a)
      return get('/hosts')
    case 'worktree list':
      return get('/worktrees', z.strictObject({ host, repo: text.optional() }).parse(a))
    case 'worktree current':
      empty.parse(a)
      return get('/worktrees/current', here)
    case 'session list':
      return get('/sessions', {
        ...z.strictObject({ host, worktree: text.optional(), status: text.optional() }).parse(a),
        me,
      })
    case 'session show': {
      const q = z.strictObject({ session: segment, host }).parse(a)
      return get('/sessions/' + q.session, { host: q.host, me })
    }
    case 'session read': {
      const q = z.strictObject({ session: segment, host, limit: count.default(20) }).parse(a)
      return get('/sessions/' + q.session + '/entries', { host: q.host, limit: q.limit })
    }
    case 'terminal list':
      return get('/terminals', z.strictObject({ host, worktree: text.optional() }).parse(a))
    case 'terminal read': {
      const q = z
        .strictObject({ terminal: segment, host, limit: count.default(50), screen: z.boolean().optional() })
        .parse(a)
      return get('/terminals/' + q.terminal + '/output', {
        host: q.host,
        limit: q.limit,
        screen: q.screen ? '1' : undefined,
      })
    }
    default:
      return records()
  }
  function records() {
    switch (op.cmd) {
      case 'task list':
        return get('/tasks', {
          me,
          all: z.strictObject({ all: z.boolean().optional() }).parse(a).all ? '1' : undefined,
        })
      case 'task show':
      case 'task inbox':
        return get('/tasks/' + z.strictObject({ task: z.string().regex(/^tk_[\w-]+$/) }).parse(a).task)
      case 'ticket list':
        return get('/tickets', z.strictObject({ status: text.optional() }).parse(a))
      case 'ticket events':
      case 'ticket show': {
        const { ticket, after } = z.strictObject({ ticket: segment, after: text.optional() }).parse(a)
        const path = '/tickets/' + ticket
        return op.cmd === 'ticket events' || after !== undefined ? get(path + '/events', { after }) : get(path)
      }
      case 'tool list':
        empty.parse(a)
        return get('/tools', { me })
      case 'tool show':
        return get('/tools/' + encodeURIComponent(z.strictObject({ name: ToolRef }).parse(a).name), { me })
      case 'browser list': {
        const { ticket } = z.strictObject({ ticket: text.optional() }).parse(a)
        return get('/browser/spaces', ticket ? { ticket } : { me })
      }
      case 'video status':
        empty.parse(a)
        return get('/video/status')
      case 'computer status':
      case 'computer apps':
      case 'computer windows': {
        const q = (
          op.cmd === 'computer windows' ? z.strictObject({ host, app: text }) : z.strictObject({ host })
        ).parse(a)
        return read('/computer/' + op.cmd.split(' ')[1], { method: 'POST', body: JSON.stringify({ ...q, me }), signal })
      }
      default:
        return goalsAndProfiles()
    }
  }
  function goalsAndProfiles() {
    switch (op.cmd) {
      case 'goal list':
      case 'goal show':
      case 'goal resume': {
        const path = goalBatchPath(op.cmd, a)
        return caller.local && !caller.external && path ? get(path) : denied()
      }
      case 'profile list':
        empty.parse(a)
        return get('/profiles')
      case 'profile show':
        return get('/profiles/' + z.strictObject({ id: PromptProfileId }).parse(a).id)
      case 'profile effective':
        return caller.local ? get('/profiles/effective', z.strictObject({ member: text }).parse(a)) : denied()
      default:
        return documents()
    }
  }
  async function documents() {
    switch (op.cmd) {
      case 'template list':
      case 'template show': {
        if (!caller.local || !templates) return denied()
        const { scope, name } = z
          .strictObject({
            scope: DraftScope.optional(),
            name: op.cmd === 'template show' ? DraftName : z.never().optional(),
          })
          .parse(a)
        let layers: DraftLayers
        if (scope === 'personal') layers = await templates({ personal: true })
        else {
          const current = await get('/worktrees/current', here)
          if (!current.ok && scope) return current
          if (!current.ok) layers = await templates({ personal: true })
          else {
            const { worktree } = z
              .object({ worktree: z.object({ hostId: text, id: text }) })
              .parse(await current.json())
            layers = await templates({ host: worktree.hostId, worktree: worktree.id })
          }
        }
        return Response.json(
          name
            ? resolveDraft(layers, name, scope)
            : DraftName.options.map((name) => ({ name, source: resolveDraft(layers, name, scope).source })),
        )
      }
      default:
        return knowledge()
    }
  }
  function knowledge() {
    switch (op.cmd) {
      case 'knowledge list':
        empty.parse(a)
        return get('/knowledge/list')
      case 'knowledge sources':
        return get('/knowledge/sources', z.strictObject({ topic: text }).parse(a))
      case 'knowledge search': {
        const q = z.strictObject({ text, topic: text.optional(), limit }).parse(a)
        return get('/knowledge/search', { q: q.text, topic: q.topic, limit: q.limit })
      }
      case 'knowledge text': {
        const q = z
          .strictObject({ topic: text, sourceId: text, start: z.int().nonnegative().optional(), end: count.optional() })
          .parse(a)
        return get('/knowledge/text', { topic: q.topic, source: q.sourceId, start: q.start, end: q.end })
      }
      case 'knowledge refs list':
        empty.parse(a)
        return get('/knowledge/refs/list')
      case 'knowledge refs get':
        return get('/knowledge/refs/get', z.strictObject({ set: text, id: text }).parse(a))
      case 'knowledge refs search': {
        const q = z
          .strictObject({ text: text.optional(), set: text.optional(), where: z.array(text).optional(), limit })
          .parse(a)
        return get('/knowledge/refs/search', { q: q.text, set: q.set, where: q.where, limit: q.limit })
      }
      default:
        return Response.json({ code: 'not_allowed', message: 'No batch reader for this command.' }, { status: 400 })
    }
  }
}
export async function runBatch(
  request: RequestBody,
  read: Read,
  caller: CliCaller,
  parent: AbortSignal,
  templates?: Templates,
  teamRun?: TeamRun,
) {
  const deadline = Date.now() + 60000
  const results: BatchResult[] = []
  let next = 0
  async function worker() {
    while (next < request.ops.length) {
      const index = next++,
        op = request.ops[index]!,
        id = op.id ?? index
      if (!batchAllowed(op.cmd, op.args)) {
        results[index] = batchError(id, 'not_allowed', 'Only read-only lookups are allowed.')
        continue
      }
      const timeout = batchError(id, 'timeout', 'Lookup timed out.')
      const remaining = deadline - Date.now()
      if (parent.aborted || remaining <= 0) {
        results[index] = timeout
        continue
      }
      const controller = new AbortController()
      const signal = AbortSignal.any([controller.signal, parent])
      const timer = setTimeout(() => controller.abort(), Math.min(15000, remaining))
      try {
        const work = async (): Promise<BatchResult> => {
          const res = await lookup(op, request, read, signal, caller, templates, teamRun)
          const data: unknown = await res.json()
          if (res.ok) return { id, ok: true, data }
          const parsed = failure.safeParse(data)
          return parsed.success ? { id, ok: false, error: parsed.data } : batchError(id, 'failed', 'Lookup failed.')
        }
        results[index] = await Promise.race([
          work(),
          new Promise<BatchResult>((resolve) =>
            signal.addEventListener('abort', () => resolve(timeout), { once: true }),
          ),
        ])
      } catch (e) {
        results[index] = signal.aborted
          ? timeout
          : e instanceof z.ZodError
            ? batchError(id, 'bad_request', 'Invalid lookup arguments.')
            : batchError(id, 'failed', 'Lookup failed.')
      } finally {
        clearTimeout(timer)
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker))
  return boundedBatch(results)
}
