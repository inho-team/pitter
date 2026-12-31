import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash, randomUUID } from 'node:crypto'
import { SendOutcomeUnknown } from '@pitter/core-runtime/errors'
import type { AgentBudget } from '@pitter/protocol'
import { BudgetExceeded, enforceSendBudget, threshold, type BudgetEvent } from '../shared/send-budget.js'
export { blocked } from '../shared/send-budget.js'
import type { Store } from '../storage/types.js'

type Label = { id: string; name: string }
const starts = new AsyncLocalStorage<{ bot: Label | undefined; tree: string }>()
// Before a first message has a session binding, keep its identity scoped to that async call.
export function startingAs<T>(bot: Label | undefined, tree: string, send: () => Promise<T>) {
  return starts.run({ bot: bot ? { id: bot.id, name: bot.name } : undefined, tree }, send)
}

export const activeStart = () => starts.getStore()
type Attempt = {
  session?: string
  signal?: AbortSignal
  inputBytes?: number
  bot?: Label | undefined
  project?: Label | undefined
  request?: string | undefined
}
type Group = {
  bot: string | null
  project: string | null
  inputBytes: number
  attempts: number
  failures: number
  canceled: number
  tokens?: number
  measured?: number
  unknown: number
}
type Day = Record<string, Group>
type RecordKey = { date: string; group: string; finished: boolean }
const prefix = 'agent-usage.v1.'
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const requestKey = (id: string) => prefix + 'attempt.' + digest(id)
const dateOf = (now: number) => new Date(now).toISOString().slice(0, 10)

export const warning = 'Your estimated spending reached the warning amount. Check your usage before starting more work.'

// Only counters, explicit display names and one-way identifiers enter this local ledger.
export class AgentUsage {
  constructor(
    private store: Pick<Store, 'getSetting' | 'setSetting' | 'transaction' | 'afterCommit'>,
    private notice: (text: string) => void,
    private now: () => number = Date.now,
    private event: (event: BudgetEvent) => void = () => {},
  ) {}
  policy() {
    return this.store.getSetting<AgentBudget | null>(prefix + 'budget', null)
  }
  configure(budget: AgentBudget | null) {
    this.store.setSetting(prefix + 'budget', budget)
  }
  private day(date: string) {
    return this.store.getSetting<Day>(prefix + date, {})
  }
  private aggregate(days: string[]) {
    const rows: Day = {}
    let attempts = 0,
      measured = 0,
      tokens = 0
    for (const day of days) {
      for (const [id, row] of Object.entries(this.day(day))) {
        attempts += row.attempts
        measured += row.measured ?? 0
        tokens += row.tokens ?? 0
        const total = (rows[id] ??= {
          ...row,
          tokens: 0,
          measured: 0,
          inputBytes: 0,
          attempts: 0,
          failures: 0,
          canceled: 0,
          unknown: 0,
        })
        total.tokens = (total.tokens ?? 0) + (row.tokens ?? 0)
        total.measured = (total.measured ?? 0) + (row.measured ?? 0)
        total.inputBytes += row.inputBytes
        total.attempts += row.attempts
        total.failures += row.failures
        total.canceled += row.canceled
        total.unknown += row.unknown
      }
    }
    return { rows, attempts, measured, tokens }
  }
  report(period: 'day' | 'month' = this.policy()?.period === 'month' ? 'month' : 'day', date = dateOf(this.now())) {
    const policy = this.policy()
    const key = period === 'day' ? date : date.slice(0, 7)
    const days =
      period === 'day'
        ? [date]
        : Array.from(
            { length: new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0)).getUTCDate() },
            (_, i) => key + '-' + String(i + 1).padStart(2, '0'),
          )
    const { rows, attempts, measured, tokens } = this.aggregate(days)
    const estimate = (n: number) => (policy ? n * policy.estimateCents : null)
    const estimatedCents = estimate(attempts)
    const active = policy?.period === period
    const warn = policy && threshold(policy)
    return {
      period: key,
      timezone: 'UTC',
      policy,
      attempts,
      estimatedCents,
      actualCostCents: null,
      providerTokens: measured ? tokens : null,
      missingTokenCounts: attempts - measured,
      warning: active && !!warn && estimatedCents !== null && estimatedCents >= warn,
      nextWouldExceed:
        active &&
        !!policy.limitCents &&
        estimatedCents !== null &&
        estimatedCents + policy.estimateCents > policy.limitCents,
      groups: Object.values(rows).map((row) => ({ ...row, estimatedCents: estimate(row.attempts) })),
    }
  }
  private allowance(policy: AgentBudget, session: string, date: string, approved: boolean, reserve: boolean) {
    const key = prefix + 'session.' + digest(session)
    const attempts =
      policy.period === 'session' ? this.store.getSetting(key, 0 as number) : this.report(policy.period, date).attempts
    const alert = enforceSendBudget(policy, attempts, date, approved, (event) => {
      if (event.type === 'session.budget_exceeded') this.event(event)
      else if (reserve) this.store.afterCommit(() => this.event(event))
    })
    if (reserve && policy.period === 'session') this.store.setSetting(key, attempts + 1)
    return alert
  }
  checkSend(session: string) {
    const policy = this.policy()
    try {
      if (policy) this.allowance(policy, session, dateOf(this.now()), false, false)
      return undefined
    } catch (error) {
      if (error instanceof BudgetExceeded) return error.data
      throw error
    }
  }
  // Called inside the same SQLite transaction as the session checkpoint.
  reserve({ bot, project, request, session, inputBytes = 0 }: Attempt, approved = false) {
    const date = dateOf(this.now()),
      key = requestKey(request ?? randomUUID())
    let alert = false
    if (this.store.getSetting<RecordKey | null>(key, null)) return
    const policy = this.policy()
    if (policy) alert = this.allowance(policy, session ?? 'bot:' + (bot?.id ?? 'unbound'), date, approved, true)
    const group = digest([bot?.id, project?.id])
    const day = this.day(date)
    const row = (day[group] ??= {
      bot: bot?.name ?? null,
      project: project?.name ?? null,
      inputBytes: 0,
      attempts: 0,
      failures: 0,
      canceled: 0,
      unknown: 0,
    })
    row.inputBytes += inputBytes
    row.attempts++
    row.unknown++
    this.store.setSetting(prefix + date, day)
    this.store.setSetting(key, { date, group, finished: false })
    if (alert) this.store.afterCommit(() => this.notice(warning))
  }
  finish(request: string, outcome: 'success' | 'failure' | 'cancellation') {
    this.store.transaction(() => {
      this.complete(request, outcome)
    })
  }
  complete(
    request: string,
    outcome: 'success' | 'failure' | 'cancellation',
    usage?: { input: number; output: number },
  ) {
    const key = requestKey(request)
    const entry = this.store.getSetting<RecordKey | null>(key, null)
    if (!entry || entry.finished) return
    const day = this.day(entry.date),
      row = day[entry.group]!
    row.unknown--
    if (
      usage &&
      [usage.input, usage.output, usage.input + usage.output].every((n) => Number.isSafeInteger(n) && n >= 0)
    ) {
      row.tokens = (row.tokens ?? 0) + usage.input + usage.output
      row.measured = (row.measured ?? 0) + 1
    }
    if (outcome === 'failure') row.failures++
    if (outcome === 'cancellation') row.canceled++
    this.store.setSetting(prefix + entry.date, day)
    this.store.setSetting(key, { ...entry, finished: true })
  }
  async run<T>(attempt: Attempt, send: () => Promise<T>, waitForResult = false) {
    const request = attempt.request ?? randomUUID()
    this.store.transaction(() => {
      this.reserve({ ...attempt, request })
    })
    let result: T
    try {
      result = await send()
    } catch (error) {
      if (!(error instanceof SendOutcomeUnknown))
        this.finish(request, attempt.signal?.aborted ? 'cancellation' : 'failure')
      throw error
    }
    if (!waitForResult) this.finish(request, attempt.signal?.aborted ? 'cancellation' : 'success')
    return result
  }
}
