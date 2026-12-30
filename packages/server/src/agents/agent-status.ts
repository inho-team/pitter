import { EventEmitter } from 'node:events'
import type { AgentSummary, HostSummary } from '@pitter/protocol'
import type { LocalSessions } from './local-session.js'

type ScreenListener = (hostId: string, sessions: AgentSummary[], available: string[]) => void

type Sub = {
  close?: () => void
  sessions: Map<string, AgentSummary>
  available: string[]
  checking?: Promise<void>
  /** The first list has arrived on the current subscription. */
  ready: boolean
}

export type AgentStatusOptions = {
  firstPaint?: Promise<void>
  local: Pick<LocalSessions, 'list' | 'available' | 'subscribe'>
  /** Agents running in that device's terminals. */
  terminals?: (hostId: string) => AgentSummary[]
  /** Sessions to leave out of the list (hidden repositories). */
  hidden?: (s: AgentSummary) => boolean
}

export class AgentStatusWatcher extends EventEmitter {
  private readonly subs = new Map<string, Sub>()
  /** Terminal agents last announced per device. */
  private readonly shown = new Map<string, string>()

  constructor(private readonly opts: AgentStatusOptions) {
    super()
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
    return [...chats, ...this.terminals(hostId)]
      .map((s) => (this.opts.hidden?.(s) ? { ...s, hidden: true as const } : s))
      .sort((a, b) => b.updatedAt - a.updatedAt)
  }

  async reconcile(hostId: string) {
    const sub = this.subs.get(hostId)
    if (!sub) return
    // Opening a screen while the host connects needs the same CLI probes.
    return (sub.checking ??= this.discover(hostId, sub).finally(() => {
      delete sub.checking
    }))
  }
  private async discover(hostId: string, sub: Sub) {
    if (this.opts.firstPaint) await this.opts.firstPaint
    if (this.subs.get(hostId) !== sub) return
    const available = await this.opts.local.available()
    if (this.subs.get(hostId) === sub && sub.available.join() !== available.join()) {
      sub.available = available
      this.publish(hostId)
    }
  }
  available(hostId: string): string[] {
    return this.subs.get(hostId)?.available ?? []
  }

  hosts(): string[] {
    return [...new Set([...this.subs.keys(), ...this.shown.keys()])]
  }

  /** Finds chat sessions only. Terminal agents cannot be sent chat messages. */
  find(hostId: string, sessionId: string): AgentSummary | undefined {
    return this.subs.get(hostId)?.sessions.get(sessionId)
  }

  readonly synchronousChatStatus = true

  terminalStatus(hostId: string, handle: string) {
    return this.terminals(hostId).find((s) => s.terminalId === handle)?.status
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
    const sub: Sub = { sessions: new Map(), available: [], ready: false }
    this.subs.set(hostId, sub)
    const local = this.opts.local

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
  }
  private stop(hostId: string): void {
    const sub = this.subs.get(hostId)
    if (!sub) return
    sub.close?.()
    this.subs.delete(hostId)
    this.publish(hostId)
  }
}

const signature = (list: AgentSummary[]) => (list.length ? JSON.stringify(list) : undefined)
