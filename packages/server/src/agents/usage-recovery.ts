import { profileHome } from '../hosts/local-profile-files.js'
import type { AgentItem, ClientMessage, UsageWindow, AgentSummary } from '@pitter/protocol'
import { savedOr } from '../storage/settings.js'
import type { Store } from '../storage/store.js'
import { accountQuota, quotaKey, recordQuota } from '../hosts/local-quota.js'
import { savedLaunch } from '../hosts/local-launch.js'
import type { LocalProvider } from './local-provider.js'
import type { Session, Limit } from './local-session-history.js'

type Policy = {
  enabled(): boolean
  check(summary: AgentSummary): void
  lang(): 'en' | 'ko'
  notify(event: 'sent' | 'stopped'): void
}
type Send = Extract<ClientMessage, { type: 'agent.send' }>
const changed = 'This request has already ended or changed.'
const wait = 'Wait for the usage limit to reset or choose another agent.'
const minute = 60_000

/** A pending limit belongs to one immutable session checkpoint. A new prompt,
 * stop, option change or close invalidates it, even during a provider check. */
export class UsageRecovery {
  private policy?: Policy
  private readonly busy = new Set<string>()
  private readonly probes = new Map<string, number>()
  constructor(
    private readonly options: {
      store: Store
      dataDir?: string
      sessions: ReadonlyMap<string, Session>
      providers: LocalProvider[]
      cancel(s: Session): void
      send(m: Send, guard: () => string): Promise<void>
    },
  ) {}

  start(policy: Policy) {
    this.policy = policy
    return () => {
      if (this.policy === policy) this.policy = undefined
    }
  }

  capture(s: Session, items: AgentItem[], item: AgentItem, windows: UsageWindow[]) {
    const full = windows.filter((w) => w.usedPercent === 100 && w.resetsAt && w.resetsAt > Date.now())
    const resetsAt = Math.max(...full.map((w) => w.resetsAt!))
    item.reason = 'usage_limit'
    item.engine = s.summary.agent
    item.recovery = 'unavailable'
    if (
      !full.length ||
      !s.providerId ||
      !s.turnId ||
      s.automation ||
      s.continuation ||
      s.queue?.messages.length ||
      items.some((i) => i.approval || i.ask || i.tool)
    )
      return
    item.resetsAt = resetsAt
    item.retryLimit = true
    item.recovery = ['claude', 'codex'].includes(s.summary.agent) && this.consented(s) ? 'pending' : 'off'
    return { item, resetsAt, kinds: full.map((w) => w.kind) }
  }

  async retry({ hostId, sessionId, itemId }: Extract<ClientMessage, { type: 'agent.retryLimit' }>) {
    const s = this.options.sessions.get(sessionId)
    if (!s?.limit || s.summary.hostId !== hostId || s.limit.item.id !== itemId || this.busy.has(sessionId))
      throw new Error(changed)
    if (s.limit.resetsAt > Date.now()) throw new Error(wait)
    await this.resume(s, s.limit, false)
  }

  private consented(s: Session) {
    const revokedAt = savedOr<unknown>(this.options.store, 'usage.autoResumeRevokedAt', 0, null)
    return this.policy?.enabled() === true && typeof revokedAt === 'number' && revokedAt < s.startedAt
  }
  async tick() {
    const policy = this.policy
    if (!policy) return
    for (const s of this.options.sessions.values()) {
      const limit = s.limit
      if (limit?.item.recovery !== 'pending') continue
      if (!this.consented(s) || Date.now() > limit.resetsAt + 24 * 60 * minute) {
        this.options.cancel(s)
        continue
      }
      if (this.busy.has(s.summary.sessionId) || Date.now() < limit.resetsAt) continue
      try {
        await this.resume(s, limit, true)
      } catch {
        if (this.policy === policy && this.options.sessions.get(s.summary.sessionId) === s) {
          this.options.cancel(s)
          policy.notify('stopped')
        }
      }
      if (this.policy !== policy) return
    }
  }

  private quota(s: Session, limit: Limit) {
    const reading = accountQuota(this.options.store, s.summary.agent, s.profile)
    if (
      !reading?.updatedAt ||
      reading.updatedAt < Math.max(limit.resetsAt, Date.now() - 15 * minute) ||
      reading.updatedAt > Date.now()
    )
      return false
    if (reading.windows.some((w) => w.usedPercent >= 100)) return false
    return limit.kinds.every((kind) => reading.windows.some((w) => w.kind === kind))
  }

  private async refresh(s: Session) {
    const { agent } = s.summary
    const provider = this.options.providers.find((p) => p.id === agent)
    const key = quotaKey(agent, s.profile)
    if (!provider?.readQuota || Date.now() < (this.probes.get(key) ?? 0)) return
    this.probes.set(key, Date.now() + minute)
    const home = profileHome(this.options.dataDir, agent, s.profile)
    const windows = await (home ? provider.readQuota(home) : provider.readQuota())
    if (this.consented(s) && this.options.sessions.get(s.summary.sessionId) === s)
      recordQuota(this.options.store, agent, windows, s.profile)
  }

  private async resume(s: Session, limit: Limit, automatic: boolean) {
    const { hostId, sessionId, agent } = s.summary
    const policy = this.policy
    if (!policy) throw new Error(changed)
    const text = policy.lang() === 'ko' ? '계속 진행하세요.' : 'Continue.'
    const check = () => {
      if (
        this.policy !== policy ||
        this.options.sessions.get(sessionId) !== s ||
        s.phase !== 'idle' ||
        (automatic && !this.consented(s))
      )
        throw new Error(changed)
      if (savedLaunch(this.options.store).agents.find((a) => a.id === agent)?.enabled === false)
        throw new Error(changed)
      policy.check(s.summary)
    }
    this.busy.add(sessionId)
    try {
      check()
      if (automatic && !this.quota(s, limit)) {
        await this.refresh(s)
        check()
        if (!this.quota(s, limit)) return
      }
      await this.options.send(
        { v: 1, type: 'agent.send', hostId, sessionId, text, reqId: 'recovery:' + s.userId, immediate: true },
        () => {
          check()
          if (automatic && !this.quota(s, limit)) throw new Error(wait)
          return text
        },
      )
      policy.notify('sent')
    } finally {
      this.busy.delete(sessionId)
    }
  }
}
