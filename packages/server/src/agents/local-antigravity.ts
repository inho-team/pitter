import { providerPrompt } from './local-visual-guide.js'
import { agyLimit, QuotaReached } from '../hosts/local-quota.js'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { access, constants } from 'node:fs/promises'
import { delimiter, isAbsolute, join } from 'node:path'
import { createInterface } from 'node:readline'
import * as z from 'zod'
import type { AgentItem } from '@pitter/protocol'
import { ownProcess, providerEnvironment, type LocalProvider, type ProviderTurn } from './local-provider.js'

const failure = () => new Error('Could not continue the conversation. Check the last reply before trying again.')

const profile = {
  command: 'agy',
  args: ['acp'],
  agent: z.object({ name: z.literal('Antigravity ACP Server'), version: z.literal('1.6.4') }),
  allow: 'allow',
  deny: 'deny',
} as const

async function executable() {
  const { command } = profile
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(dir)) continue
    const path = join(dir, process.platform === 'win32' ? command + '.exe' : command)
    try {
      await access(path, constants.X_OK)
      return path
    } catch {
      continue
    }
  }
}

const id = z.union([z.string(), z.int()])
const frame = z.object({
  jsonrpc: z.literal('2.0'),
  id: id.optional(),
  method: z.string().optional(),
  params: z.unknown().optional(),
  result: z.unknown().optional(),
  error: z.unknown().optional(),
})
const text = z.object({ type: z.literal('text'), text: z.string() })
const detail = z.discriminatedUnion('type', [
  z.object({ type: z.literal('content'), content: text }),
  z.object({ type: z.literal('diff'), path: z.string(), oldText: z.string().nullish(), newText: z.string() }),
])
const tool = z.object({
  toolCallId: z.string().min(1),
  title: z.string().optional(),
  status: z.enum(['pending', 'in_progress', 'completed', 'failed']).optional(),
  content: z.array(detail).optional(),
})
function describe(call: z.infer<typeof tool>) {
  return call.content
    ?.map((part) => (part.type === 'content' ? part.content.text : [part.path, part.oldText, part.newText].join('\n')))
    .join('\n')
}

const permission = z.object({
  toolCall: tool.extend({ title: z.string().min(1) }),
  options: z.array(z.object({ kind: z.string(), optionId: z.string(), name: z.string().min(1) })),
})
async function decision(turn: ProviderTurn, turnId: string, params: unknown) {
  const { toolCall, options } = permission.parse(params)
  const once = options.filter(
    (o) =>
      (o.kind === 'allow_once' && o.optionId === profile.allow) ||
      (o.kind === 'reject_once' && o.optionId === profile.deny),
  )
  const cancelled = { outcome: { outcome: 'cancelled' } }
  if (once.length !== 2 || new Set(options.map((o) => o.optionId)).size !== options.length) return cancelled
  const optionId = await turn.approve({
    turnId,
    id: randomUUID(),
    revision: 1,
    kind: 'approval',
    approval: {
      title: toolCall.title,
      detail: describe(toolCall),
      state: 'pending',
      options: once.map((o) => ({ id: o.optionId, label: o.name, intent: o.kind })),
    },
  })
  if (!once.some((o) => o.optionId === optionId)) return cancelled
  return { outcome: { outcome: 'selected', optionId } }
}

function updates(turn: ProviderTurn, turnId: string) {
  let bubble: AgentItem | undefined
  const calls = new Map<string, AgentItem>()
  function updateTool(data: unknown) {
    const call = tool.parse(data)
    const previous = calls.get(call.toolCallId)
    const name = call.title ?? previous?.tool?.name
    if (!name) throw failure()
    const state = call.status === 'completed' || call.status === 'failed' ? call.status : 'running'
    const item: AgentItem = {
      id: previous?.id ?? randomUUID(),
      turnId,
      kind: 'tool',
      revision: (previous?.revision ?? 0) + 1,
      tool: {
        name,
        input: previous?.tool?.input ?? (state === 'running' ? (describe(call) ?? '') : ''),
        state,
        output: state === 'running' ? undefined : describe(call),
      },
    }
    calls.set(call.toolCallId, item)
    turn.item(item)
  }
  return (data: unknown) => {
    const { sessionUpdate, content } = z
      .object({ sessionUpdate: z.string(), content: z.unknown().optional() })
      .parse(data)
    if (sessionUpdate === 'agent_message_chunk' || sessionUpdate === 'agent_thought_chunk') {
      const kind = sessionUpdate === 'agent_message_chunk' ? 'assistant' : 'reasoning'
      if (bubble?.kind !== kind) bubble = { id: randomUUID(), turnId, kind, revision: 0, text: '' }
      bubble = { ...bubble, revision: bubble.revision + 1, text: bubble.text + text.parse(content).text }
      turn.item(bubble)
    } else if (sessionUpdate === 'tool_call' || sessionUpdate === 'tool_call_update') {
      bubble = undefined
      updateTool(data)
    }
    return bubble?.kind === 'assistant' ? bubble.text : undefined
  }
}

const init = z.object({
  protocolVersion: z.literal(1),
  agentInfo: z.unknown(),
  agentCapabilities: z.object({ loadSession: z.literal(true) }),
})
const mode = z.object({ currentModeId: z.literal('default') })
const options = z
  .array(z.object({ id: z.string(), currentValue: z.unknown() }))
  .refine((entries) => entries.every((entry) => entry.id !== 'mode' || entry.currentValue === 'default'))
const opened = z.object({ sessionId: z.uuid(), modes: mode, configOptions: options.optional() })
function checkMode(update: unknown) {
  const { sessionUpdate } = z.object({ sessionUpdate: z.string() }).parse(update)
  if (sessionUpdate === 'current_mode_update') mode.parse(update)
  if (sessionUpdate === 'config_option_update') z.object({ configOptions: options }).parse(update)
}
const completed = z.object({
  stopReason: z.literal('end_turn'),
  usage: z.object({ inputTokens: z.int().nonnegative(), outputTokens: z.int().nonnegative() }).nullish(),
  _meta: z
    .object({
      quota: z
        .object({
          token_count: z.object({ input_tokens: z.int().nonnegative(), output_tokens: z.int().nonnegative() }),
        })
        .optional(),
    })
    .optional(),
})

async function run(turn: ProviderTurn) {
  if (turn.effort !== undefined) throw failure()
  const path = await executable()
  if (!path || turn.signal.aborted || (turn.providerId !== undefined && !z.uuid().safeParse(turn.providerId).success))
    throw failure()
  const child = spawn(path, profile.args, {
    cwd: turn.cwd,
    env: providerEnvironment(turn),
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
  })
  ownProcess(turn, child)
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
  const reader = lines[Symbol.asyncIterator]()
  const turnId = randomUUID()
  let lastReply: string | undefined
  const update = updates(turn, turnId)
  const stopped = Promise.withResolvers<never>()
  let closed = false
  const fail = () => stopped.reject(failure())
  child.on('error', fail)
  child.stdin.on('error', fail)
  lines.on('error', fail)
  child.on('close', () => {
    closed = true
    fail()
  })
  const timer = setTimeout(fail, 60_000)
  const answered = new Set<string | number>()
  let seq = 0
  let sessionId = turn.providerId
  let observedId: string | undefined
  let active = false
  const cancelling = Promise.withResolvers<void>()
  let cancelTimer: NodeJS.Timeout | undefined
  function cancel() {
    if (!active || child.stdin.destroyed || child.stdin.writableEnded) return fail()
    cancelling.resolve()
    cancelTimer = setTimeout(fail, 15000)
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId } }) + '\n')
  }
  turn.signal.addEventListener('abort', cancel, { once: true })
  function send(message: object) {
    if (turn.signal.aborted || child.stdin.destroyed || child.stdin.writableEnded) throw failure()
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
  }
  function observe(params: unknown) {
    const event = z.object({ sessionId: z.uuid(), update: z.unknown() }).parse(params)
    observedId ??= event.sessionId
    if (event.sessionId !== observedId || (sessionId && event.sessionId !== sessionId)) throw failure()
    checkMode(event.update)
    if (active && !turn.signal.aborted) lastReply = update(event.update)
  }
  async function request(method: string, params: object) {
    const id = ++seq
    send({ id, method, params })
    while (true) {
      const line = await reader.next()
      if (line.done) throw failure()
      const msg = frame.parse(JSON.parse(line.value))
      if (!msg.method) {
        if (msg.id !== id || msg.error !== undefined || msg.result == null) throw failure()
        return msg.result
      }
      if (msg.method === 'session/update' && msg.id === undefined) {
        observe(msg.params)
      } else if (msg.method === 'session/request_permission' && msg.id !== undefined && active) {
        if (z.object({ sessionId: z.uuid() }).parse(msg.params).sessionId !== sessionId) throw failure()
        if (answered.has(msg.id)) throw failure()
        answered.add(msg.id)
        if (turn.signal.aborted) continue
        const result = await Promise.race([decision(turn, turnId, msg.params), cancelling.promise])
        if (turn.signal.aborted) continue
        send({ id: msg.id, result })
      } else if (msg.id !== undefined) throw failure()
    }
  }
  async function chat() {
    const info = init.parse(await request('initialize', { protocolVersion: 1, clientCapabilities: {} }))
    profile.agent.parse(info.agentInfo)
    const params = {
      cwd: turn.cwd,
      mcpServers: (turn.mcpServers ?? []).map((s) => ({ ...s, type: 'http', headers: [] })),
      sessionId,
    }
    const response = opened.parse(await request(sessionId ? 'session/load' : 'session/new', params))
    if (sessionId && response.sessionId !== sessionId) throw failure()
    sessionId ??= response.sessionId
    if (observedId && observedId !== sessionId) throw failure()
    turn.connected(sessionId)
    // Let replay notifications drain before accepting updates for this prompt.
    await request('session/set_mode', { sessionId, modeId: 'default' })
    if (turn.model) await request('session/set_model', { sessionId, modelId: turn.model })
    clearTimeout(timer)
    const prompt = [
      { type: 'text', text: providerPrompt(turn) },
      ...turn.files.map((file) => ({ type: 'resource_link', name: file.name, uri: pathToFileURL(file.path).href })),
    ]
    turn.started(turnId)
    active = true
    const responseBody = await request('session/prompt', { sessionId, prompt })
    if (
      turn.signal.aborted &&
      z.object({ stopReason: z.enum(['cancelled', 'end_turn']) }).safeParse(responseBody).success
    )
      return 'cancelled' as const
    const result = completed.parse(responseBody)
    const exhausted = agyLimit(lastReply ?? '')
    if (exhausted) {
      turn.quota?.([exhausted])
      throw new QuotaReached()
    }
    const counts = result._meta?.quota?.token_count
    if (result.usage) turn.usage({ input: result.usage.inputTokens, output: result.usage.outputTokens })
    else if (counts) turn.usage({ input: counts.input_tokens, output: counts.output_tokens })
  }
  try {
    const result = await Promise.race([chat(), stopped.promise])
    if (result === 'cancelled') throw new DOMException('Cancelled', 'AbortError')
  } catch (error) {
    if (error instanceof QuotaReached) throw error
    if (error instanceof DOMException && error.name === 'AbortError' && turn.signal.aborted) throw error
    throw failure()
  } finally {
    clearTimeout(timer)
    clearTimeout(cancelTimer)
    turn.signal.removeEventListener('abort', cancel)
    lines.close()
    if (!closed) {
      // Give the CLI time to cancel a running tool and flush the conversation before terminating it.
      await new Promise<void>((resolve) => {
        const timeout = setTimeout(() => {
          child.kill()
          resolve()
        }, 1500)
        child.once('close', () => {
          clearTimeout(timeout)
          resolve()
        })
        child.stdin.end()
      })
    }
  }
}

export function antigravityProvider(): LocalProvider {
  return {
    id: 'antigravity',
    available: async () => !!(await executable()),
    run,
    async models() {
      const path = await executable()
      if (!path) return []
      const execute = promisify(execFile)
      const opts = { env: providerEnvironment(), windowsHide: true, timeout: 15000 }
      try {
        const version = await execute(path, ['--version'], opts)
        profile.agent.shape.version.parse(version.stdout.trim())
        const { stdout } = await execute(path, ['models'], opts)
        return stdout
          .trimEnd()
          .split(/\r?\n/)
          .map((line) => {
            const [id, label] = z
              .tuple([z.string().regex(/^[\w][\w.-]{0,255}$/), z.string().min(1)])
              .parse(line.split('\t'))
            return { id, label, isDefault: false, efforts: [] }
          })
      } catch {
        return []
      }
    },
  }
}
