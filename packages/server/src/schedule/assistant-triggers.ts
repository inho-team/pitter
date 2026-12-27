import { createHash } from 'node:crypto'
import {
  triggerKinds,
  type AgentSummary,
  type AssistantRules,
  type PendingAsk,
  type Ticket,
  type TriggerKind,
} from '@pitter/protocol'
import type { SettingsStore } from '../storage/assistant-rules.js'

type Session = Pick<AgentSummary, 'hostId' | 'sessionId'>
type Work = Session & Pick<AgentSummary, 'worktreeId' | 'status' | 'lastMessage' | 'updatedAt'>
type Sources = {
  asks: { watch(listener: (asks: PendingAsk[]) => void): () => void }
  watcher: { hosts(): string[]; list(host: string): Work[] }
  tickets: { snapshot(): { tickets: Pick<Ticket, 'id' | 'assigneeId' | 'status' | 'createdAt' | 'updatedAt'>[] } }
  attention: { muted(ref: Session, worktree?: string): boolean }
}
type Entry = { since: number; last?: number; version?: string }
const key = 'assistant.triggerHistory'
const identity = (...values: unknown[]) => createHash('sha256').update(JSON.stringify(values)).digest('base64url')

export class AssistantTriggers {
  private pending: PendingAsk[] = []
  private stop: (() => void) | undefined
  constructor(private sources: Sources) {}
  close() {
    this.stop?.()
    this.stop = undefined
    this.pending = []
  }

  tick(
    store: SettingsStore,
    now: number,
    rules: AssistantRules,
    send: (kind: TriggerKind, count: number, limit: number) => boolean,
  ) {
    const triggers = rules.enabled ? rules.triggers : undefined
    const { asks } = this.sources
    if (triggers?.staleAsk.enabled)
      this.stop ??= asks.watch((list) => {
        this.pending = list
      })
    else if (this.stop) this.close()
    const previous = store.getSetting<Record<string, Entry>>(key, {})
    const next: Record<string, Entry> = {}
    for (const kind of triggerKinds) {
      const rule = triggers?.[kind]
      if (!rule?.enabled) continue
      const due: Entry[] = []
      const consider = (id: string, since: number, muted = false, version?: string) => {
        const old = previous[id]
        const entry: Entry =
          old && old.version === version ? { ...old } : { since: old ? now : since, ...(version ? { version } : {}) }
        next[id] = entry
        if (
          !muted &&
          now - entry.since >= rule.minutes * 60000 &&
          now - (entry.last ?? -Infinity) >= rule.cooldown * 60000
        )
          due.push(entry)
      }
      this.collect(kind, now, consider)
      if (due.length && send(kind, due.length, rule.limit)) for (const entry of due) entry.last = now
    }
    if (JSON.stringify(previous) !== JSON.stringify(next)) store.setSetting(key, next)
  }

  private collect(
    kind: TriggerKind,
    now: number,
    consider: (id: string, since: number, muted?: boolean, version?: string) => void,
  ) {
    const { watcher, tickets, attention } = this.sources
    if (kind === 'idleTicket') {
      for (const t of tickets.snapshot().tickets)
        if (t.status === 'todo' && t.assigneeId === null)
          consider(identity(kind, t.id), t.createdAt, false, String(t.updatedAt))
    } else {
      for (const host of watcher.hosts()) {
        const sessions = watcher.list(host)
        if (kind === 'stalledWork') {
          for (const s of sessions)
            if (s.status === 'working')
              consider(
                identity(kind, host, s.sessionId),
                s.updatedAt,
                attention.muted(s, s.worktreeId),
                identity(s.updatedAt, s.lastMessage),
              )
        } else {
          for (const a of this.pending)
            if (a.hostId === host) {
              const s = sessions.find((s) => s.sessionId === a.sessionId)
              if (s?.status === 'attention')
                consider(
                  identity(kind, host, a.sessionId, a.item.id, a.item.revision),
                  a.item.observedAt ?? now,
                  attention.muted(a, s.worktreeId),
                )
            }
        }
      }
    }
  }
}
