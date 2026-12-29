import { EventEmitter } from 'node:events'
import type { OpenAgent, OrcaConnection, OrcaTerminal } from '../orca/client.js'
import { cleanChatTitle, isRetiredAgent, type AgentSummary, type HostSummary } from '@pitter/protocol'
import type { OrcaDeps } from '../orca/orca-deps.js'

type ScreenListener = (hostId: string, sessions: AgentSummary[], available: string[]) => void

type Sub = {
  gen: number
  revision: number
  close?: () => void
  timer?: ReturnType<typeof setTimeout>
  /** When to ask for the agent list again. */
  listing?: ReturnType<typeof setTimeout>
  polling?: ReturnType<typeof setTimeout>
  panesComplete?: boolean
  panes: AgentSummary[]
  sessions: Map<string, AgentSummary>
  available: string[]
  /** The first list has arrived on the current subscription. */
  ready: boolean
}

export type AgentStatusOptions = {
  local?: import('./local-session.js').LocalSessions
  deps: Pick<OrcaDeps, 'subscribeAgentStatus' | 'listAgents' | 'listOpenAgents' | 'listTerminals'>
  connection: (hostId: string) => OrcaConnection
  log: (line: string) => void
  /** Agents running in that device's terminals. */
  terminals?: (hostId: string) => AgentSummary[]
  /** Sessions to leave out of the list (hidden repositories). */
  hidden?: (s: AgentSummary) => boolean
  retryMs?: number
}

/**
 * Subscribes to agentSession.subscribeStatus on every connected device and keeps the session list.
 * Agents running in terminals go into the same list. Every change emits 'agents' (hostId, sessions, available). sessions are ordered by most recent change.
 */
export class AgentStatusWatcher extends EventEmitter {
  private readonly subs = new Map<string, Sub>()
  /** Terminal agents last announced per device. */
  private readonly shown = new Map<string, string>()
  private readonly retryMs: number

  constructor(private readonly opts: AgentStatusOptions) {
    super()
    this.retryMs = opts.retryMs ?? 5000
  }

  private readonly screens = new Set<ScreenListener>()
  private readonly notifyScreens: ScreenListener = (...args) => {
    // Subscriptions changed by a callback apply to the next status event.
    const current = [...this.screens]
    for (const screen of current) screen(...args)
  }

  /** Share one watcher subscription across local windows and registered phones. */
  watchScreen(screen: ScreenListener): () => void {
    if (!this.screens.size) this.on('agents', this.notifyScreens)
    this.screens.add(screen)
    return () => {
      if (this.screens.delete(screen) && !this.screens.size) this.off('agents', this.notifyScreens)
    }
  }

  /** Opens and closes subscriptions to match the device's connection state. */
  sync(hosts: HostSummary[]): void {
    const connected = new Set(hosts.filter((h) => h.state === 'connected').map((h) => h.id))
    for (const id of connected) if (!this.subs.has(id)) this.start(id)
    for (const id of this.subs.keys()) if (!connected.has(id)) this.stop(id)
  }

  list(hostId: string): AgentSummary[] {
    const chats = this.subs.get(hostId)?.sessions.values() ?? []
    return [...chats, ...(this.subs.get(hostId)?.panes ?? []), ...this.terminals(hostId)]
      .map((s) => (this.opts.hidden?.(s) ? { ...s, hidden: true as const } : s))
      .sort((a, b) => b.updatedAt - a.updatedAt)
  }

  // A chat can be open while missing from the subscription. Do not overwrite the current state or attach a terminal as a chat.
  async reconcile(hostId: string) {
    const sub = this.subs.get(hostId)
    if (!sub) return
    if (this.opts.local) {
      const available = await this.opts.local.available()
      if (this.subs.get(hostId) === sub && sub.available.join() !== available.join()) {
        sub.available = available
        this.publish(hostId)
      }
      return
    }
    const { gen, revision } = sub
    try {
      const { agents } = await this.opts.deps.listOpenAgents(this.opts.connection(hostId))
      if (this.subs.get(hostId) !== sub || gen !== sub.gen || revision !== sub.revision) return
      let changed = false
      for (const a of agents) {
        if (a.kind !== 'chat' || !a.sessionId || !a.agent || sub.sessions.has(a.sessionId)) continue
        sub.sessions.set(a.sessionId, {
          hostId,
          sessionId: a.sessionId,
          agent: a.agent,
          worktreeId: a.worktreeId,
          title: cleanChatTitle(a.title) ?? a.agent,
          status: a.status,
          updatedAt: a.updatedAt,
          ...(a.lastMessage ? { lastMessage: a.lastMessage.slice(0, 200) } : {}),
        })
        changed = true
      }
      if (changed) this.publish(hostId)
    } catch {
      this.opts.log('Could not recheck the list of open chats.')
    }
  }

  available(hostId: string): string[] {
    return this.subs.get(hostId)?.available ?? []
  }

  hosts(): string[] {
    return [...new Set([...this.subs.keys(), ...this.shown.keys()])]
  }

  /** A failed or truncated poll is not proof that a terminal agent has exited. */
  terminalStatus(hostId: string, handle: string) {
    const sub = this.subs.get(hostId)
    return sub?.panes.find((p) => p.terminalId === handle)?.status ?? (sub?.panesComplete ? undefined : 'unknown')
  }

  /** Finds chat sessions only. Terminal agents cannot be sent chat messages. */
  find(hostId: string, sessionId: string): AgentSummary | undefined {
    return this.subs.get(hostId)?.sessions.get(sessionId)
  }

  /** Whether the current subscription has delivered the session list. Right after connecting, orca may still be restoring chats. */
  get synchronousChatStatus() {
    return !!this.opts.local
  }

  ready(hostId: string): boolean {
    return this.subs.get(hostId)?.ready ?? false
  }

  /** Announces if the terminal agents changed. */
  refresh(hostId: string): void {
    if (signature(this.terminals(hostId)) !== this.shown.get(hostId)) this.publish(hostId)
  }

  /** The hidden repositories changed. Mark the sessions again and announce. */
  rehide(hostId: string): void {
    if (this.hosts().includes(hostId)) this.publish(hostId)
  }

  private terminals(hostId: string): AgentSummary[] {
    return this.opts.terminals?.(hostId) ?? []
  }

  stopAll(): void {
    for (const id of this.subs.keys()) this.stop(id)
  }

  private publish(hostId: string): void {
    const terminals = signature(this.terminals(hostId))
    if (terminals) this.shown.set(hostId, terminals)
    else this.shown.delete(hostId)
    this.emit('agents', hostId, this.list(hostId), this.available(hostId))
  }

  private start(hostId: string): void {
    const sub: Sub = { gen: 0, revision: 0, panes: [], sessions: new Map(), available: [], ready: false }
    this.subs.set(hostId, sub)
    const local = this.opts.local
    if (local) {
      const refresh = () => {
        sub.sessions = new Map(local.list(hostId).map((s) => [s.sessionId, s]))
        sub.ready = true
        this.publish(hostId)
      }
      sub.close = local.subscribe((event) => {
        if (event.hostId !== hostId) return
        refresh()
        if (event.type === 'agent.ended') this.emit('removed', hostId, [event.sessionId])
      })
      refresh()
      void this.reconcile(hostId)
      return
    }
    this.open(hostId, sub)
    void this.pollTerminals(hostId, sub)
  }

  // The chat status subscription has no Orca terminals. Read again only after the previous read finishes.
  private async pollTerminals(hostId: string, sub: Sub) {
    const live = () => this.subs.get(hostId) === sub
    let next: AgentSummary[]
    try {
      const conn = this.opts.connection(hostId)
      const { agents, truncated } = await this.opts.deps.listOpenAgents(conn)
      if (!live()) return
      const panes = agents.filter((a) => a.kind === 'terminal' && a.paneKey)
      next = panes.length ? matchTerminals(hostId, panes, await this.opts.deps.listTerminals(conn)) : []
      sub.panesComplete =
        !truncated && panes.length === next.length && !agents.some((a) => a.kind === 'terminal' && !a.paneKey)
    } catch {
      sub.panesComplete = false
      next = sub.panes.map((s) => ({ ...s, status: 'unknown' }))
    }
    if (!live()) return
    sub.polling = setTimeout(() => void this.pollTerminals(hostId, sub), 3000)
    sub.polling.unref?.()
    if (signature(next) === signature(sub.panes)) return
    sub.panes = next
    this.publish(hostId)
  }

  private open(hostId: string, sub: Sub): void {
    const gen = ++sub.gen
    const live = () => this.subs.get(hostId) === sub && sub.gen === gen
    const conn = this.opts.connection(hostId)
    // One failure must not leave the new tab menu empty. Keep asking until it arrives.
    const listAgents = () => {
      void this.opts.deps
        .listAgents(conn)
        .then((agents) => {
          if (!live()) return
          sub.available = agents.filter((agent) => !isRetiredAgent(agent))
          this.publish(hostId)
        })
        .catch((e) => {
          if (!live()) return
          this.opts.log(`agent list failed: ${hostId.slice(0, 8)}: ${(e as Error).message}`)
          sub.listing = setTimeout(() => live() && listAgents(), this.retryMs)
          sub.listing.unref?.()
        })
    }
    clearTimeout(sub.listing)
    listAgents()
    const retry = () => {
      if (!live()) return
      sub.gen++
      sub.close = undefined
      sub.ready = false
      for (const [id, s] of sub.sessions) sub.sessions.set(id, { ...s, status: 'unknown' })
      this.publish(hostId)
      sub.timer = setTimeout(() => this.subs.get(hostId) === sub && this.open(hostId, sub), this.retryMs)
      sub.timer.unref?.()
    }
    this.opts.deps
      .subscribeAgentStatus(conn, hostId, {
        onSnapshot: (sessions) => {
          if (!live()) return
          sub.revision++
          const previous = sub.sessions
          sub.sessions = new Map(sessions.map((s) => [s.sessionId, s]))
          sub.ready = true
          this.publish(hostId)
          if ([...previous.keys()].some((id) => !sub.sessions.has(id))) void this.reconcile(hostId)
        },
        onStatus: (s) => {
          if (!live()) return
          if ((sub.sessions.get(s.sessionId)?.updatedAt ?? -Infinity) > s.updatedAt) return
          sub.sessions.set(s.sessionId, s)
          this.publish(hostId)
        },
        onRemoved: (ids) => {
          if (!live()) return
          sub.revision++
          for (const id of ids) sub.sessions.delete(id)
          this.emit('removed', hostId, ids)
          this.publish(hostId)
        },
        onEnd: (why) => {
          if (!live()) return
          if (why.error) this.opts.log(`agent status subscription ended: ${hostId.slice(0, 8)}: ${why.error}`)
          retry()
        },
      })
      .then((h) => {
        if (live()) sub.close = h.close
        else h.close()
      })
      .catch((e) => {
        this.opts.log(`agent status subscription failed: ${hostId.slice(0, 8)}: ${(e as Error).message}`)
        retry()
      })
  }

  private stop(hostId: string): void {
    const sub = this.subs.get(hostId)
    if (!sub) return
    sub.gen++
    if (sub.timer) clearTimeout(sub.timer)
    clearTimeout(sub.listing)
    clearTimeout(sub.polling)
    sub.close?.()
    this.subs.delete(hostId)
    this.publish(hostId)
  }
}

const signature = (list: AgentSummary[]) => (list.length ? JSON.stringify(list) : undefined)

// The terminal handle is the same even if the conversation ID is missing or appears later. Do not guess from the title or agent name.
function matchTerminals(hostId: string, panes: OpenAgent[], terminals: OrcaTerminal[]): AgentSummary[] {
  const result: AgentSummary[] = []
  for (const t of terminals) {
    if (!t.live || !t.paneKey) continue
    const matches = panes.filter((a) => a.worktreeId === t.worktreeId && a.paneKey === t.paneKey)
    const a = matches[0]
    if (!a || matches.length !== 1) continue
    result.push({
      hostId,
      sessionId: t.handle,
      terminalId: t.handle,
      worktreeId: t.worktreeId,
      agent: a.agent ?? 'agent',
      title:
        cleanChatTitle(a.title) ??
        cleanChatTitle(t.paneTitle) ??
        cleanChatTitle(a.workspace) ??
        cleanChatTitle(t.title) ??
        a.agent ??
        'Terminal',
      status: a.status,
      updatedAt: a.updatedAt,
      ...(a.lastMessage ? { lastMessage: a.lastMessage.slice(0, 200) } : {}),
    })
  }
  return result
}
