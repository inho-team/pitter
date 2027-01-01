import * as z from 'zod'
import type { HostsService } from '../hosts/hosts-service.js'
import type { Store } from '../storage/store.js'
import type { Terminals } from '../terminals/terminals.js'
import type { ExecutionGrant, ExecutionGrants } from '../remote/execution-grants.js'

const requestId = z.uuid()
const size = { cols: z.int().min(2).max(500), rows: z.int().min(2).max(200) }
const text = z.string().trim().min(1).max(32000)
const terminal = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('terminal.read') }),
  z.strictObject({ op: z.literal('terminal.open'), requestId, ...size }),
  z.strictObject({ op: z.literal('terminal.resize'), requestId, ...size }),
  z.strictObject({ op: z.literal('terminal.input'), requestId, data: z.string().min(1).max(16384) }),
  z.strictObject({ op: z.literal('terminal.close'), requestId }),
])
const chat = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('chat.read') }),
  z.strictObject({ op: z.literal('chat.start'), requestId, agent: z.enum(['antigravity', 'codex', 'claude']), text }),
  z.strictObject({ op: z.literal('chat.send'), requestId, text }),
  z.strictObject({ op: z.literal('chat.stop'), requestId }),
  z.strictObject({
    op: z.literal('chat.approve'),
    requestId,
    itemId: z.string().min(1).max(1024),
    revision: z.int(),
    optionId: z.string().min(1).max(1024),
  }),
])
export const command = z.union([terminal, chat])
const packet = z.strictObject({ version: z.literal(1), id: z.uuid(), command, denyOnly: z.literal(true).optional() })
function refused(): never {
  throw Error('Remote project unavailable')
}

export class Execution {
  private busy = new Set<string>()
  constructor(
    private store: Store,
    private grants: ExecutionGrants,
    private hosts: HostsService,
    private terminals: Terminals,
  ) {}
  async projects() {
    const local = this.hosts.summaries().find((h) => this.hosts.localProjects(h.id))
    if (!local) return []
    const { worktrees } = await this.hosts.localProjects(local.id)!.list()
    const counts = new Map<string, number>()
    const name = (path: string) => path.split(/[\\/]/).pop() || path
    for (const w of worktrees) counts.set(name(w.path), (counts.get(name(w.path)) ?? 0) + 1)
    return worktrees.map((w) => ({
      hostId: local.id,
      worktreeId: w.id,
      project: counts.get(name(w.path)) === 1 ? name(w.path) : w.path,
    }))
  }
  async run(input: unknown, token: string) {
    const { id, version, command: c, denyOnly } = packet.parse(input)
    const term = terminal.safeParse(c)
    const authorize = () => this.grants.authorize(id, token, version, term.success ? 'terminal' : 'chat')
    const grant = authorize()
    const local = this.hosts.localProjects(grant.hostId)
    if (!local || this.busy.has(id)) return refused()
    this.busy.add(id)
    try {
      await local.root(grant.worktreeId)
      authorize()
      if ('requestId' in c) {
        // Record admission before any side effect. An interrupted write is never replayed.
        const key = 'execution.sent.' + id + '.' + c.requestId
        if (this.store.getSetting(key, false)) return refused()
        this.store.setSetting(key, true)
      }
      const result = term.success
        ? await this.shell(grant, term.data, authorize)
        : await this.conversation(grant, chat.parse(c), denyOnly)
      authorize()
      return result
    } finally {
      this.busy.delete(id)
    }
  }
  private async shell(g: ExecutionGrant, c: z.infer<typeof terminal>, authorize: () => ExecutionGrant) {
    const { hostId, worktreeId } = g
    const key = 'execution.terminal.' + g.id
    let id = this.store.getSetting<string | null>(key, null)
    const closed = { open: false, output: '' }
    if (id) {
      const tree = await this.hosts.tree(hostId)
      authorize()
      if (!tree.some((r) => r.worktrees.some((w) => w.id === worktreeId && w.terminals.some((t) => t.id === id)))) {
        id = null
        this.store.setSetting(key, null)
      }
    }
    if (c.op === 'terminal.open') {
      if (id) return refused()
      id = await this.terminals.open(hostId, worktreeId)
      this.store.setSetting(key, id)
      authorize()
    }
    if (!id) {
      if (c.op === 'terminal.read') return closed
      return refused()
    }
    if (c.op === 'terminal.close') {
      await this.terminals.close(hostId, id)
      this.store.setSetting(key, null)
      return closed
    }
    if (c.op === 'terminal.input') await this.terminals.input(hostId, id, c.data)
    if ('cols' in c) await this.terminals.viewport(hostId, id, c.cols, c.rows)
    authorize()
    let output = ''
    const stream = await this.terminals.openStream(
      hostId,
      id,
      { cols: 80, rows: 24, observe: true },
      {
        onSnapshot: (s) => {
          output = s.serialized
        },
        onData: (d) => {
          output += d
        },
        onResize: () => {},
        onEnd: () => {},
      },
    )
    stream.close()
    return { open: true, output: output.slice(-262144) }
  }
  private async conversation(g: ExecutionGrant, c: z.infer<typeof chat>, denyOnly = false) {
    const { hostId, worktreeId } = g
    const sessions = this.hosts.localSessions
    if (!sessions) return refused()
    const key = 'execution.chat.' + g.id
    let sessionId = this.store.getSetting<string | null>(key, null)
    if (sessionId && !sessions.list(hostId).some((s) => s.sessionId === sessionId)) {
      this.store.setSetting(key, null)
      sessionId = null
    }
    const reqId = 'requestId' in c ? g.id + ':' + c.requestId : ''
    if (c.op === 'chat.start') {
      if (sessionId) return refused()
      this.hosts.router?.check(hostId, '', c.agent)
      sessionId = await sessions.create({
        v: 1,
        type: 'agent.create',
        reqId,
        agent: c.agent,
        hostId,
        worktreeId,
        text: c.text,
      })
      this.store.setSetting(key, sessionId)
    }
    if (!sessionId) {
      if (c.op === 'chat.read') return { open: false, working: false, items: [] }
      return refused()
    }
    const target = { v: 1 as const, hostId, sessionId }
    const summary = sessions.list(hostId).find((s) => s.sessionId === sessionId)
    if (summary?.worktreeId !== worktreeId) return refused()
    if (c.op === 'chat.send') {
      this.hosts.router?.check(hostId, sessionId, summary.agent)
      await sessions.send({ ...target, type: 'agent.send', reqId, text: c.text })
    }
    if (c.op === 'chat.stop') sessions.stop({ ...target, type: 'agent.stop', reqId })
    if (c.op === 'chat.approve') this.approve(g, sessionId, c, reqId, denyOnly)
    const { working, items } = sessions.snapshot(hostId, sessionId)
    const recent = items
      .filter((i) => i.kind === 'user' || i.kind === 'assistant' || i.kind === 'approval' || i.kind === 'status')
      .slice(-60)
    return {
      open: true,
      working,
      items: recent.map(({ kind, id, revision, text, approval }) => ({ kind, id, revision, text, approval })),
    }
  }
  private approve(
    g: ExecutionGrant,
    sessionId: string,
    c: Extract<z.infer<typeof chat>, { op: 'chat.approve' }>,
    reqId: string,
    denyOnly: boolean,
  ) {
    const sessions = this.hosts.localSessions!
    const { hostId } = g
    const target = { v: 1 as const, hostId, sessionId }
    const { itemId, revision, optionId } = c
    const item = sessions.snapshot(hostId, sessionId).items.find((i) => i.id === itemId)
    const option = item?.approval?.options.find((o) => o.id === optionId)
    if (!option || !['allow_once', 'reject_once'].includes(option.intent ?? '')) return refused()
    if (denyOnly && option.intent !== 'reject_once') return refused()
    sessions.approve({ ...target, type: 'agent.approve', reqId, itemId, revision, optionId })
  }
}
