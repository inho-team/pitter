import { createHash } from 'node:crypto'
import type { AgentItem, ClientMessage, TerminalBinding, TerminalConversation } from '@pitter/protocol'
import type { WsOptions } from './ws-options.js'
import { historyBudget } from '../agents/history-budget.js'
import { bareTerminalId, isDaemonTerminal } from '../shared/terminal-id.js'
import { ProjectAccessDenied } from '../shared/errors.js'
import type { Viewer } from '../terminals/terminal-relay.js'

type Command = Extract<ClientMessage, { type: 'terminal.chat' }>
type Watch = Extract<ClientMessage, { type: 'terminal.watchChat' }>
type Ref = Pick<Command, 'hostId' | 'terminalId'>
type Target = Ref & TerminalBinding
const refKey = (r: Ref) => JSON.stringify([r.hostId, r.terminalId])
const source = (r: Target) =>
  createHash('sha256')
    .update(JSON.stringify([r.hostId, r.terminalId, r.sessionId, r.incarnation]))
    .digest('hex')
const stale = () => new ProjectAccessDenied('Open the terminal again to check the conversation.')

/** One screen connection. Neither shell output nor a supplied session id creates a binding. */
export class TerminalChat {
  private watches = new Map<string, Watch>()
  private keys = new Map<string, { ref: string; key: string }>()
  private unsubscribe: (() => void) | undefined
  constructor(
    private opts: WsOptions,
    private viewer: Viewer,
    private device: string | null,
    private connected: () => boolean,
  ) {}

  private current({ hostId, terminalId }: Ref, binding?: TerminalBinding) {
    const agents = this.opts.terminals.agents
    if (!agents || !this.connected() || !isDaemonTerminal(terminalId)) return
    const b = agents.find(hostId, bareTerminalId(terminalId))?.binding
    if (!b || (binding && (b.sessionId !== binding.sessionId || b.incarnation !== binding.incarnation))) return
    const chat = agents.local
      .list(hostId)
      .find(
        (s) =>
          s.sessionId === b.sessionId && s.hostId === hostId && s.agent === b.agent && s.worktreeId === b.worktreeId,
      )
    if (!chat) return
    return { chat, b, local: agents.local }
  }
  private async checked(ref: Ref, binding?: TerminalBinding) {
    const hit = this.current(ref, binding)
    if (!hit) return
    const projects = this.opts.hosts.localProjects(ref.hostId)
    if (!projects || (await projects.root(hit.b.worktreeId).catch(() => null)) !== hit.b.cwd) return
    const next = this.current(ref, binding)
    if (next?.b === hit.b) return next
  }
  private item(r: Target, item: AgentItem): AgentItem {
    const row = { ...item }
    delete row.imageKey
    if (item.kind !== 'user' || !item.images) return row
    const { id, sequence, images } = item
    const tag = JSON.stringify([source(r), id, sequence, images])
    let grant = this.keys.get(tag)
    if (!grant) {
      const registry = this.opts.hosts.terminalImages
      const key = registry.issue({
        host: r.hostId,
        device: this.device,
        valid: () => !!this.current(r, r),
        read: async (index) => {
          const hit = await this.checked(r, r)
          if (!hit?.local.image || index < 0 || index >= images) return { ok: false }
          const { items } = hit.local.snapshot(r.hostId, r.sessionId)
          if (!items.some((i) => i.kind === 'user' && i.id === id && i.sequence === sequence && i.images === images))
            return { ok: false }
          return hit.local.image(r.hostId, r.sessionId, id, index)
        },
      })
      grant = { ref: refKey(r), key }
      this.keys.set(tag, grant)
      if (this.keys.size > 2048) {
        const oldest = this.keys.keys().next().value!
        registry.drop(this.keys.get(oldest)!.key)
        this.keys.delete(oldest)
      }
    }
    return { ...row, imageKey: grant.key }
  }
  private async read(
    ref: Ref,
    binding?: TerminalBinding,
    cursor?: { source: string; beforeOffset: number },
    active = () => true,
  ): Promise<TerminalConversation | null> {
    const hit = await this.checked(ref, binding)
    if (!hit || !active()) return null
    const { sessionId, incarnation, agent } = hit.b
    const { status, model, effort } = hit.chat
    const result: TerminalConversation = {
      sessionId,
      incarnation,
      agent,
      status: status === 'unknown' ? 'attention' : status,
      ...(model ? { model } : {}),
      ...(effort ? { effort } : {}),
    }
    if (!binding) return result
    const r = { hostId: ref.hostId, terminalId: ref.terminalId, sessionId, incarnation }
    result.source = source(r)
    const { items } = hit.local.snapshot(r.hostId, r.sessionId)
    if (cursor && (cursor.source !== result.source || cursor.beforeOffset > items.length)) return null
    const end = cursor?.beforeOffset ?? items.length
    const page = historyBudget({ items: items.slice(Math.max(0, end - 100), end) })
    result.items = page.items.map((item) => this.item(r, item))
    if (end > page.items.length) result.beforeOffset = end - page.items.length
    return result
  }
  async handle(m: Command, guard?: () => void) {
    const { hostId, terminalId, action, reqId } = m
    const binding = action.kind === 'probe' ? undefined : action.binding
    if (action.kind === 'send' || action.kind === 'stop') {
      const hit = await this.checked(m, binding)
      if (!hit) throw stale()
      const { sessionId, agent } = hit.b
      const snap = hit.local.snapshot(hostId, sessionId)
      if (snap.items.some((i) => i.approval?.state === 'pending' || i.ask?.state === 'pending')) throw stale()
      if (action.kind === 'stop') {
        if (action.agent !== agent || hit.chat.status !== 'working' || !snap.working || !snap.turnId) throw stale()
        hit.local.stop({ v: 1, type: 'agent.stop', hostId, sessionId, turnId: snap.turnId })
      } else {
        const message = {
          v: 1,
          type: 'agent.send',
          hostId,
          sessionId,
          text: action.text,
          files: action.files,
          immediate: true,
          reqId: this.opts.agents.local.requestId(this.viewer, this.device, reqId),
        } as const
        if (!hit.local.admitted(message)) {
          if (hit.chat.status !== 'idle' || snap.working || snap.queue?.messages.length) throw stale()
          const current = () => {
            guard?.()
            return this.connected() && this.current(m, binding)?.b === hit.b
          }
          await this.opts.leases.follow(hostId, sessionId, current, () =>
            hit.local.send(
              message,
              () => this.opts.files.take(action.files),
              () => {
                guard?.()
                if (this.current(m, binding)?.b !== hit.b) throw stale()
                this.opts.hosts.router?.check(hostId, sessionId, agent)
                return action.text
              },
              true,
            ),
          )
        }
      }
    }
    const conversation = await this.read(m, binding, action.kind === 'read' ? action.cursor : undefined)
    if (this.connected())
      this.viewer.send({ v: 1, type: 'terminal.conversation', reqId, hostId, terminalId, conversation })
  }
  private async publish(m: Watch) {
    const { hostId, terminalId, watchId } = m
    const current = () => this.watches.get(refKey(m)) === m
    const page = await this.read(m, m.binding, undefined, current).catch(() => null)
    if (!this.connected() || !current()) return
    const conversation = page?.source === m.source ? page : null
    if (!conversation) this.detach(m)
    this.viewer.send({ v: 1, type: 'terminal.liveChat', hostId, terminalId, watchId, conversation, replace: false })
  }
  watch(m: Watch) {
    if (this.watches.size >= 64 && !this.watches.has(refKey(m))) throw stale()
    this.watches.set(refKey(m), m)
    this.unsubscribe ??= this.opts.terminals.agents?.local.subscribe((e) => {
      for (const w of this.watches.values())
        if (w.binding.sessionId === e.sessionId && w.hostId === e.hostId) void this.publish(w)
    })
    return this.publish(m)
  }
  detach(ref: Ref, watchId?: string) {
    const id = refKey(ref)
    if (watchId && this.watches.get(id)?.watchId !== watchId) return
    this.watches.delete(id)
    for (const [tag, entry] of this.keys)
      if (entry.ref === id) {
        this.opts.hosts.terminalImages.drop(entry.key)
        this.keys.delete(tag)
      }
  }
  close() {
    this.unsubscribe?.()
    this.watches.clear()
    for (const entry of this.keys.values()) this.opts.hosts.terminalImages.drop(entry.key)
    this.keys.clear()
  }
}
