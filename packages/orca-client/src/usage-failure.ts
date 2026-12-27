import type { AgentItem, AgentSummary } from '@pitter/protocol'
type Obj = Record<string, unknown>
const object = (value: unknown): Obj => (typeof value === 'object' && value !== null ? (value as Obj) : {})
const timestamp = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 8640000000000000 ? value : undefined

/** Keep only the verdict and time. Provider messages and account labels can contain private data. */
export function usageFailure(body: Obj): Pick<AgentItem, 'reason' | 'resetsAt'> {
  const failure = object(body.failure)
  const text = [
    body.error,
    object(body.error).message,
    body.message,
    body.failure,
    failure.message,
    body.text,
    body.reason,
  ]
    .filter((v) => typeof v === 'string')
    .join(' ')
    .slice(0, 8192)
  if (
    failure.kind !== 'usageLimitReached' &&
    !/\b(?:usage[ _-]?limit|rate[ _-]?limit|quota|resets\b)|사용량?\s*한도/i.test(text)
  )
    return {}
  const iso = /\b(\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d))/i.exec(text)?.[1]
  const resetsAt =
    timestamp(object(failure.usageLimit).resetsAt) ??
    timestamp(body.resetsAt) ??
    timestamp(iso ? Date.parse(iso) : undefined)
  return { reason: 'usage_limit', ...(resetsAt ? { resetsAt } : {}) }
}

export function usageContinuation(value: unknown): Pick<AgentSummary, 'usageLimitContinue'> {
  const { turnItemId, state, resetsAt } = object(value)
  if (
    typeof turnItemId !== 'string' ||
    !turnItemId ||
    typeof resetsAt !== 'number' ||
    !timestamp(resetsAt) ||
    !(state === 'off' || state === 'scheduled' || state === 'cancelled' || state === 'failed')
  )
    return {}
  return { usageLimitContinue: { turnItemId, state, resetsAt } }
}
