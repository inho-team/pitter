import { randomUUID } from 'node:crypto'
import type { AgentItem, AgentSummary, EngineUsage, RecoveryState, UsageWindow } from '@pitter/protocol'
import type { AgentLoad, AgentBatch } from '@pitter/orca-client'
import type { Store } from '../storage/store.js'
import type { SendReceipts } from './send-receipts.js'

type Target = { hostId: string; sessionId: string; itemId: string; engine: string; worktreeId: string }
type Cut = Target & { reqId: string; resetsAt?: number; due?: number; state: RecoveryState; windows: string[] }
type Options = {
  store: Pick<Store, 'getSetting' | 'setSetting'>
  receipts: SendReceipts
  enabled(): boolean
  summary(host: string, id: string): AgentSummary | undefined
  exhausted(host: string, engine: string): UsageWindow[]
  supported(host: string): boolean
  native(host: string): Promise<boolean>
  load(target: Target): Promise<AgentLoad>
  refresh(host: string): Promise<EngineUsage[]>
  send(target: Target, fence: number, check: () => Promise<void>): Promise<void>
  notify(event: 'resuming' | 'stopped' | 'sent', engine: string): void
  update(host: string, id: string): void
  now(): number
}
const key = (host: string, session: string) => JSON.stringify([host, session])
const pendingKey = 'usage.recovery.pending.v1'
const historyKey = (host: string, session: string, item: string) =>
  'usage.recovery.turn.' + JSON.stringify([host, session, item])
const chainKey = (host: string, session: string) => 'usage.recovery.chain.' + key(host, session)
const minute = 60000

function ready(engines: EngineUsage[], cut: Cut, now: number) {
  const e = engines.find((x) => x.engine === cut.engine)
  return (
    e?.status === 'ok' &&
    !!e.updatedAt &&
    e.updatedAt <= now &&
    now - e.updatedAt <= 15 * minute &&
    e.updatedAt >= (cut.resetsAt ?? 0) &&
    !!e.windows.length &&
    cut.windows.every((kind) => e.windows.some((w) => w.kind === kind)) &&
    e.windows.every((w) => w.usedPercent >= 0 && w.usedPercent < 100 && (w.resetsAt === undefined || w.resetsAt > now))
  )
}

/** Persist only turn identity, reset and disposition. Never persist prompts or provider failures. */
export class UsageRecovery {
  private readonly current = new Map<string, Cut>()
  private readonly busy = new Set<string>()
  private closed = false
  constructor(private readonly o: Options) {
    for (const saved of o.store.getSetting<Cut[]>(pendingKey, [])) {
      const cut = this.read(saved.hostId, saved.sessionId, saved.itemId)
      if (cut?.state === 'pending') this.current.set(key(cut.hostId, cut.sessionId), cut)
    }
  }
  private read(h: string, s: string, id: string) {
    return this.o.store.getSetting<Cut | undefined>(historyKey(h, s, id), undefined)
  }
  private persist(c: Cut) {
    this.o.store.setSetting(historyKey(c.hostId, c.sessionId, c.itemId), c)
    this.o.store.setSetting(
      pendingKey,
      [...this.current.values()].filter((x) => x.state === 'pending'),
    )
  }
  private finish(c: Cut, state: RecoveryState) {
    c.state = state
    this.persist(c)
    if (state === 'sent' || state === 'stopped') this.o.notify(state, c.engine)
    this.o.update(c.hostId, c.sessionId)
  }
  /** Explicit sends supersede a pending wake even while refreshing or capturing a checkpoint. */
  supersede(host: string, session: string, manual = false) {
    const k = key(host, session)
    const c = this.current.get(k)
    this.current.delete(k)
    if (c?.state === 'pending') this.finish(c, 'stopped')
    else if (c?.state === 'off') {
      c.state = 'stopped'
      this.persist(c)
      this.o.update(host, session)
    }
    if (manual && this.o.store.getSetting(chainKey(host, session), false))
      this.o.store.setSetting(chainKey(host, session), false)
  }
  private replacePrior(prior: Cut | undefined, id: string) {
    if (!prior || prior.itemId === id || prior.state !== 'pending') return
    prior.state = 'stopped'
    this.persist(prior)
    this.o.notify('stopped', prior.engine)
  }
  private register(s: AgentSummary, id: string, reset: number | undefined, windows: UsageWindow[], live: boolean) {
    const { hostId: h, sessionId: sid } = s
    const k = key(h, sid)
    const prior = this.current.get(k)
    this.replacePrior(prior, id)
    const saved = prior?.itemId === id ? prior : this.read(h, sid, id)
    if (saved && (saved.engine !== s.agent || saved.worktreeId !== s.worktreeId)) return
    const native = s.usageLimitContinue?.turnItemId === id ? s.usageLimitContinue : undefined
    const resetsAt = reset ?? native?.resetsAt ?? saved?.resetsAt
    const state = this.disposition(s, native, resetsAt, live)
    const cut: Cut = saved ?? {
      hostId: h,
      sessionId: sid,
      itemId: id,
      engine: s.agent,
      worktreeId: s.worktreeId,
      reqId: randomUUID(),
      state,
      windows: windows.map((w) => w.kind),
    }
    this.current.set(k, cut)
    if (['sent', 'stopped'].includes(cut.state) && saved) return saved
    if (saved && native && native.state !== 'off' && saved.state !== state) this.finish(cut, state)
    this.schedule(cut, resetsAt, state, !!saved, windows)
    return cut
  }
  private disposition(
    s: AgentSummary,
    native: AgentSummary['usageLimitContinue'],
    reset: number | undefined,
    live: boolean,
  ): RecoveryState {
    if (native?.state === 'scheduled') return 'orca'
    if (native && native.state !== 'off') return 'stopped'
    if (!this.o.supported(s.hostId)) return 'unavailable'
    if (!live || !reset || reset <= this.o.now() || !this.o.enabled()) return 'off'
    return this.o.store.getSetting(chainKey(s.hostId, s.sessionId), false) ? 'off' : 'pending'
  }
  private schedule(c: Cut, reset: number | undefined, state: RecoveryState, saved: boolean, windows: UsageWindow[]) {
    const fromUsage = windows.length > 0 && !c.windows.length
    if (saved && !fromUsage && (c.resetsAt || !reset)) return
    if (fromUsage) c.windows = windows.map((w) => w.kind)
    if (reset) c.resetsAt = reset
    if (reset && c.state !== 'orca' && (state === 'pending' || c.state === 'pending')) {
      c.state = 'pending'
      c.due = reset + minute
    }
    this.persist(c)
  }
  /** Status also covers assistant and CLI-created structured sessions with no open viewer. */
  status(s: AgentSummary) {
    if (s.terminalId !== undefined) return
    if (s.hidden) return this.supersede(s.hostId, s.sessionId)
    if (s.status === 'working' || s.status === 'attention') return this.supersede(s.hostId, s.sessionId)
    const info = s.usageLimitContinue
    if (s.status === 'idle' && info) {
      const existing = this.current.get(key(s.hostId, s.sessionId))
      if (
        existing?.itemId === info.turnItemId &&
        (info.state === 'off' ||
          (info.state === 'scheduled' && existing.state === 'orca') ||
          existing.state === 'stopped' ||
          existing.state === 'sent')
      )
        return
      const windows = this.o.exhausted(s.hostId, s.agent)
      const reset = Math.max(info.resetsAt, ...windows.map((w) => w.resetsAt ?? 0))
      this.register(s, info.turnItemId, reset, windows, true)
      this.o.update(s.hostId, s.sessionId)
    }
  }
  /** Correlate a root failure status to its own turn, even when it arrives in a later batch. */
  observe(h: string, sid: string, items: Map<string, AgentItem>, working: boolean, live: boolean) {
    const s = this.o.summary(h, sid)
    if (!s || s.terminalId !== undefined || s.hidden) return []
    const list = [...items.values()]
    const last = list.findLast((i) => !i.childTurn && (i.kind === 'user' || i.kind === 'turn'))
    const current = this.current.get(key(h, sid))
    if (live && current && (working || last?.id !== current.itemId)) this.supersede(h, sid)
    const changes: AgentItem[] = []
    const facts = new Map(
      list.filter((i) => i.kind === 'status' && i.reason === 'usage_limit' && i.turnId).map((i) => [i.turnId, i]),
    )
    for (const item of list) {
      if (item.kind !== 'turn' || item.childTurn || item.label !== 'failed') continue
      const active = last === item && !working && !item.historical
      const next = this.decorate(s, item, facts.get(item.id), active, live)
      if (!next) continue
      if (
        item.recovery === next.recovery &&
        item.retryLimit === next.retryLimit &&
        item.resetsAt === next.resetsAt &&
        item.engine === next.engine
      )
        continue
      items.set(item.id, next)
      changes.push(next)
    }
    return changes
  }
  private decorate(s: AgentSummary, item: AgentItem, fact: AgentItem | undefined, active: boolean, live: boolean) {
    const { hostId: h, sessionId: sid } = s
    const native = s.usageLimitContinue?.turnItemId === item.id ? s.usageLimitContinue : undefined
    const windows = active ? this.o.exhausted(h, s.agent) : []
    const current = this.current.get(key(h, sid))
    const old = current?.itemId === item.id ? current : active || item.reason ? this.read(h, sid, item.id) : undefined
    if (!fact && !item.reason && !windows.length && !native && !old) return
    const reset =
      Math.max(...windows.map((w) => w.resetsAt ?? 0), 0) || fact?.resetsAt || item.resetsAt || native?.resetsAt
    const cut = active ? this.register(s, item.id, reset, windows, live) : old
    return banner(item, s.agent, cut, reset, active)
  }
  changed(h: string, sid: string, items: Map<string, AgentItem>, working: boolean, batch: AgentBatch) {
    if (
      !batch.cleared &&
      !batch.removed.length &&
      batch.working === undefined &&
      !batch.items.some((i) => i.kind === 'turn' || i.kind === 'user' || i.reason === 'usage_limit')
    )
      return []
    return this.observe(h, sid, items, working, true)
  }
  async tick() {
    for (const c of this.current.values()) {
      if (this.closed) return
      if (c.state !== 'pending') continue
      if (!this.o.enabled()) {
        this.finish(c, 'stopped')
        continue
      }
      if (c.due && c.due <= this.o.now()) {
        if (!this.o.summary(c.hostId, c.sessionId) && this.o.now() - c.due < 24 * 60 * minute) continue
        await this.run(c, false)
      }
    }
  }
  close() {
    this.closed = true
  }
  async retry(host: string, session: string, itemId: string) {
    const c = this.current.get(key(host, session))
    if (!c || c.itemId !== itemId || !['off', 'pending'].includes(c.state) || !(await this.run(c, true)))
      throw new Error('This turn cannot resume. Check the usage limit and current conversation.')
  }
  private valid(c: Cut, manual: boolean) {
    const s = this.o.summary(c.hostId, c.sessionId)
    return (
      !this.closed &&
      this.current.get(key(c.hostId, c.sessionId)) === c &&
      (manual || this.o.enabled()) &&
      s?.status === 'idle' &&
      !s.hidden &&
      s.terminalId === undefined &&
      s.agent === c.engine &&
      s.worktreeId === c.worktreeId &&
      (!s.usageLimitContinue ||
        (s.usageLimitContinue.turnItemId === c.itemId && s.usageLimitContinue.state === 'off')) &&
      this.o.supported(c.hostId)
    )
  }
  private async check(c: Cut, manual: boolean) {
    if (!this.valid(c, manual) || (await this.o.native(c.hostId)))
      throw new Error('Host owns continuation or session changed')
    const load = await this.o.load(c)
    if (
      load.working !== false ||
      load.asks !== 0 ||
      load.queued !== 0 ||
      load.background !== 0 ||
      load.failedItemId !== c.itemId ||
      !this.valid(c, manual)
    )
      throw new Error('No matching idle turn')
    if (!load.fence || !Number.isSafeInteger(load.fence) || load.fence < 1) throw new Error('Missing runtime fence')
    return load.fence
  }
  private async run(c: Cut, manual: boolean) {
    const k = key(c.hostId, c.sessionId)
    if (this.busy.has(k)) return false
    this.busy.add(k)
    try {
      if (!this.valid(c, manual)) return this.abandon(c)
      const native = await this.o.native(c.hostId)
      if (!this.valid(c, manual)) return this.abandon(c)
      if (native) {
        this.finish(c, 'orca')
        return false
      }
      if (!manual && !(await this.available(c))) return false
      const fence = await this.check(c, manual)
      if (!this.valid(c, manual)) return this.abandon(c)
      // A crash or an unknown RPC outcome consumes this attempt permanently.
      c.state = 'stopped'
      this.persist(c)
      this.o.store.setSetting(chainKey(c.hostId, c.sessionId), true)
      this.o.notify('resuming', c.engine)
      await this.o.receipts.run(null, c, async () => {
        if (!this.valid(c, manual)) throw new Error('Superseded')
        await this.o.send(c, fence, async () => {
          if ((await this.check(c, manual)) !== fence) throw new Error('Runtime changed')
        })
      })
      this.finish(c, 'sent')
      return true
    } catch {
      if (!this.closed && this.current.get(k) === c && c.state !== 'orca') this.finish(c, 'stopped')
      return false
    } finally {
      this.busy.delete(k)
    }
  }
  private abandon(c: Cut) {
    if (!this.closed && this.current.get(key(c.hostId, c.sessionId)) === c) this.finish(c, 'stopped')
    return false
  }
  private async available(c: Cut) {
    if (!c.resetsAt || this.o.now() - c.resetsAt > 24 * 60 * minute) return this.abandon(c)
    const engines = await this.o.refresh(c.hostId).catch(() => [])
    if (ready(engines, c, this.o.now())) return true
    if (!this.closed && this.current.get(key(c.hostId, c.sessionId)) === c) {
      c.due = this.o.now() + 5 * minute
      this.persist(c)
    }
    return false
  }
}

function banner(
  item: AgentItem,
  engine: string,
  cut: Cut | undefined,
  reset: number | undefined,
  active: boolean,
): AgentItem {
  const { retryLimit: _retry, ...rest } = item
  return {
    ...rest,
    reason: 'usage_limit',
    engine: cut?.engine ?? engine,
    resetsAt: cut?.resetsAt ?? reset,
    recovery: cut?.state ?? 'off',
    ...(active && cut && ['pending', 'off'].includes(cut.state) ? { retryLimit: true as const } : {}),
  }
}
