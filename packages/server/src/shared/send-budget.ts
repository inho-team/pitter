import { AsyncLocalStorage } from 'node:async_hooks'
import type { AgentBudget, BudgetRefusal } from '@pitter/protocol'
import { LookupError } from './errors.js'

export const blocked =
  'This request would exceed your estimated spending limit. Wait for the next period or change the limit.'
type Amounts = Omit<BudgetRefusal, 'delivery'>
export type BudgetEvent = Amounts & {
  type: 'session.budget_exceeded' | 'session.budget_warning' | 'session.budget_override'
}
export class BudgetExceeded extends LookupError {
  constructor(readonly data: BudgetRefusal) {
    super(403, blocked)
  }
}
export function threshold(policy: AgentBudget) {
  const automatic = policy.limitCents && Math.ceil((policy.limitCents * 4) / 5)
  return automatic && policy.warnCents ? Math.min(automatic, policy.warnCents) : (automatic ?? policy.warnCents)
}
export function enforceSendBudget(
  policy: AgentBudget,
  attempts: number,
  date: string,
  approved: boolean,
  emit: (event: BudgetEvent) => void,
) {
  const { estimateCents, period, limitCents } = policy
  const used = attempts * estimateCents
  const next = used + estimateCents
  const warn = threshold(policy)
  if (limitCents) {
    const reset = new Date(date + 'T00:00:00Z')
    if (period === 'month') reset.setUTCMonth(reset.getUTCMonth() + 1, 1)
    else reset.setUTCDate(reset.getUTCDate() + 1)
    const details = {
      budget_reason: period,
      used_usd: used / 100,
      limit_usd: limitCents / 100,
      ...(period === 'session' ? {} : { resets_at: reset.toISOString() }),
    }
    if (next > limitCents) {
      emit({ ...details, type: approved ? 'session.budget_override' : 'session.budget_exceeded' })
      if (!approved) throw new BudgetExceeded({ ...details, delivery: 'budget_exceeded' })
    } else if (warn && used < warn && next >= warn)
      emit({ ...details, type: 'session.budget_warning', used_usd: next / 100 })
  }
  return !!warn && used < warn && next >= warn
}

// Only the local approval handler opens this scope. An approved send cannot queue or pass its allowance to a later turn.
type Direct = { sessionId: string; requestId: string; key?: string; spent?: boolean }
const direct = new AsyncLocalStorage<Direct>()
export function approvedSend<T>(sessionId: string, requestId: string, send: () => Promise<T>) {
  return direct.run({ sessionId, requestId }, send)
}
export function bindApproval(m: { sessionId: string; requestId: string }, key: string) {
  const grant = direct.getStore()
  if (!grant || grant.key || grant.sessionId !== m.sessionId || grant.requestId !== m.requestId) return false
  grant.key = key
  return true
}
export function consumeApproval(sessionId: string, automation?: string) {
  const grant = direct.getStore()
  if (!grant || grant.spent || !automation || grant.key !== automation || grant.sessionId !== sessionId) return false
  grant.spent = true
  return true
}
