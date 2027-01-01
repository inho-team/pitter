import { randomUUID } from 'node:crypto'
import { Screen, type SessionInfo } from '@pitter/daemon'
import type { AgentItem } from '@pitter/protocol'
import type { TerminalSessionPort } from '../hosts/local-session-port.js'
import type { DaemonStreamSink } from '../hosts/daemon-connection.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { Store } from '../storage/store.js'
import { TERMINAL_PREFIX } from '../shared/terminal-id.js'

type Binding = {
  hostId: string
  worktreeId: string
  sessionId: string
  id: string
  incarnation: string
  agent: string
  cwd: string
  createdAt: string
}
type Pane = {
  binding: Binding
  screen: Screen
  cols: number
  rows: number
  viewers: Set<DaemonStreamSink>
  draft: string
}
const setting = 'terminal.agent-bindings'
const clean = (s: string) =>
  s
    .replaceAll('\r\n', '\n')
    .replace(/[^\P{Cc}\n]/gu, '')
    .replaceAll('\n', '\r\n')
const line = (item: AgentItem) => {
  if (item.kind === 'user' || item.kind === 'assistant') return item.text ? clean(item.text) + '\r\n' : ''
  if (item.approval?.state === 'pending' || item.ask?.state === 'pending')
    return 'Open the chat to review this request.\r\n'
  return ''
}

/** A local agent owns the terminal. Only session events can change its identity and approval state. */
export class AgentTerminals {
  private readonly panes = new Map<string, Pane>()
  private readonly unsubscribe: () => void
  constructor(
    private readonly hosts: HostsService,
    readonly local: TerminalSessionPort,
    private readonly store: Store,
  ) {
    for (const b of store.getSetting<Binding[]>(setting, [])) {
      if (
        local
          .list(b.hostId)
          .some((s) => s.sessionId === b.sessionId && s.worktreeId === b.worktreeId && s.agent === b.agent)
      )
        this.attach(b)
    }
    this.unsubscribe = local.subscribe((event) => {
      const p = this.panes.get(event.sessionId)
      if (!p || p.binding.hostId !== event.hostId) return
      if (event.type === 'agent.ended') {
        this.panes.delete(event.sessionId)
        this.save()
        this.end(p)
      } else if (!event.working || event.items.some((i) => i.approval || i.ask || i.kind === 'user')) {
        this.render(p)
      }
      this.hosts.emit('tree', event.hostId)
    })
  }
  private save() {
    this.store.setSetting(
      setting,
      [...this.panes.values()].map((p) => p.binding),
    )
  }
  private end(p: Pane) {
    for (const v of p.viewers) v.onEnd({ reason: 'end' })
    p.screen.dispose()
  }
  dispose() {
    this.unsubscribe()
    for (const p of this.panes.values()) this.end(p)
    this.panes.clear()
  }
  private attach(binding: Binding) {
    const pane: Pane = { binding, cols: 80, rows: 24, screen: new Screen(80, 24), viewers: new Set(), draft: '' }
    this.panes.set(binding.sessionId, pane)
    this.render(pane)
  }
  private write(p: Pane, data: string) {
    p.screen.write(Buffer.from(data))
    for (const v of p.viewers) v.onData(data)
  }
  private render(p: Pane) {
    const { hostId, sessionId, agent } = p.binding
    const s = this.local.snapshot(hostId, sessionId)
    const text = s.items.map(line).join('').slice(-65536)
    const data = '\x1bc' + clean(agent) + '\r\n' + text + (s.working ? 'Working…' : '» ' + p.draft)
    this.write(p, data)
  }
  async create(hostId: string, worktreeId: string, agent: string) {
    const root = this.hosts.localProjects(hostId)
    if (!root || !(await this.local.available()).includes(agent)) throw new Error('Choose an available agent.')
    const cwd = await root.root(worktreeId)
    const sessionId = randomUUID()
    const id = 'agent-' + randomUUID()
    await this.local.ensureAutomation({ hostId, sessionId, agent, worktreeId, permissionMode: 'ask' })
    this.attach({
      hostId,
      sessionId,
      id,
      worktreeId,
      agent,
      cwd,
      createdAt: new Date().toISOString(),
      incarnation: randomUUID(),
    })
    this.save()
    this.hosts.emit('tree', hostId)
    return TERMINAL_PREFIX + id
  }
  list(host: string): SessionInfo[] {
    const chats = new Map(this.local.list(host).map((s) => [s.sessionId, s]))
    return [...this.panes.values()].flatMap(({ binding: b, cols, rows }): SessionInfo[] => {
      const s = chats.get(b.sessionId)
      if (!s || host !== b.hostId) return []
      return [
        {
          id: b.id,
          // The in-process terminal has no shell process. Never attribute server children to this project.
          pid: -1,
          shell: 'pitter',
          cwd: b.cwd,
          worktreeId: b.worktreeId,
          createdAt: b.createdAt,
          cols,
          rows,
          title: b.agent,
          alive: true,
          gap: false,
          agent: {
            app: b.agent,
            at: s.updatedAt,
            state: s.status === 'attention' ? 'blocked' : s.status === 'unknown' ? 'error' : s.status,
          },
        },
      ]
    })
  }
  find(host: string, id: string) {
    return [...this.panes.values()].find((p) => p.binding.hostId === host && p.binding.id === id)
  }
  async open(p: Pane, sink: DaemonStreamSink) {
    const queued: string[] = []
    const pending = {
      ...sink,
      onData: (s: string) => {
        queued.push(s)
      },
    }
    p.viewers.add(pending)
    try {
      const snapshot = await p.screen.snapshot()
      if (!this.panes.has(p.binding.sessionId)) throw new Error('The terminal was closed.')
      sink.onSnapshot({ ...snapshot, answered: true })
      for (const data of queued) sink.onData(data)
      p.viewers.add(sink)
      return {
        close: () => {
          p.viewers.delete(sink)
        },
      }
    } finally {
      p.viewers.delete(pending)
    }
  }
  resize(p: Pane, cols: number, rows: number) {
    p.cols = cols
    p.rows = rows
    p.screen.resize(cols, rows)
    for (const v of p.viewers) v.onResize({ mode: 'krill', cols, rows })
  }
  close(p: Pane) {
    const { hostId, sessionId } = p.binding
    this.local.close({ v: 1, type: 'agent.close', hostId, sessionId })
  }
  async input(p: Pane, data: string, check?: () => void) {
    const { hostId, sessionId, agent } = p.binding
    if (!this.panes.has(sessionId)) throw new Error('The terminal was closed.')
    if (data === '\x03') p.draft = ''
    else if (data === '\x7f') p.draft = Array.from(p.draft).slice(0, -1).join('')
    else if (data === '\r' && p.draft.trim()) {
      const text = p.draft
      p.draft = ''
      try {
        await this.local.send({ v: 1, type: 'agent.send', hostId, sessionId, text, immediate: true }, undefined, () => {
          check?.()
          this.hosts.router?.check(hostId, sessionId, agent)
          return text
        })
      } catch (e) {
        p.draft = text
        this.render(p)
        throw e
      }
    } else {
      if (/\p{Cc}/u.test(data)) return
      const text = data.slice(0, 32768 - p.draft.length)
      p.draft += text
      this.write(p, text)
      return
    }
    this.render(p)
  }
}
