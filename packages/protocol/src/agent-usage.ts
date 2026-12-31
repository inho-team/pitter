import * as z from 'zod'

const period = z.enum(['day', 'month'])
const cents = z.int().positive().max(100_000_000)
export const AgentBudget = z
  .strictObject({
    op: z.literal('budget'),
    period: z.enum(['day', 'month', 'session']),
    estimateCents: cents,
    warnCents: cents.optional(),
    limitCents: cents.optional(),
  })
  .refine(
    (b) =>
      (b.warnCents !== undefined || b.limitCents !== undefined) &&
      (!b.warnCents || !b.limitCents || b.warnCents <= b.limitCents),
  )
export type AgentBudget = z.infer<typeof AgentBudget>
export const AgentUsageRequest = z.union([
  z.strictObject({ op: z.literal('report'), period: period.optional(), date: z.iso.date().optional() }),
  AgentBudget,
  z.strictObject({ op: z.literal('disable') }),
])

export type BudgetRefusal = {
  delivery: 'budget_exceeded'
  budget_reason: AgentBudget['period']
  used_usd: number
  limit_usd: number
  resets_at?: string
}
