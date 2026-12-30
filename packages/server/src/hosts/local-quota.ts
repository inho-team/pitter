import { ENGINES, type EngineUsage, type UsageWindow } from '@pitter/protocol'
import { z } from 'zod'
import type { Store } from '../storage/store.js'

export class QuotaReached extends Error {
  constructor() {
    super('You reached the usage limit. Wait for it to reset or choose another agent.')
  }
}
const limit = z.object({
  usedPercent: z.number().min(0).max(100),
  windowDurationMins: z.int().positive(),
  resetsAt: z.int().positive(),
})
const codex = z.object({ primary: limit.nullish(), secondary: limit.nullish() })
export function codexWindows(value: unknown): UsageWindow[] {
  const result = codex.safeParse(value)
  if (!result.success) return []
  return [result.data.primary, result.data.secondary].flatMap((w) =>
    w
      ? [
          {
            kind: w.windowDurationMins <= 1440 ? 'session' : w.windowDurationMins <= 10080 ? 'weekly' : 'monthly',
            usedPercent: w.usedPercent,
            resetsAt: w.resetsAt * 1000,
          },
        ]
      : [],
  )
}

const claude = z.object({
  rate_limit_info: z.object({
    rateLimitType: z.enum(['five_hour', 'seven_day']),
    utilization: z.number().min(0).max(1),
    resetsAt: z.int().positive(),
  }),
})
export function claudeWindows(value: unknown): UsageWindow[] {
  const result = claude.safeParse(value)
  if (!result.success) return []
  const w = result.data.rate_limit_info
  return [
    {
      kind: w.rateLimitType === 'five_hour' ? 'session' : 'weekly',
      usedPercent: w.utilization * 100,
      resetsAt: w.resetsAt * 1000,
    },
  ]
}

export function agyLimit(text: string): UsageWindow | undefined {
  const match =
    /^⚠️?\s*Individual quota reached\. Please upgrade your subscription to increase your limits\. Resets in (?:(\d{1,3})d\s*)?(?:(\d{1,3})h\s*)?(?:(\d{1,3})m\s*)?(?:(\d{1,3})s)?\.?$/u.exec(
      text.trim(),
    )
  if (!match) return
  const seconds =
    Number(match[1] ?? 0) * 86400 + Number(match[2] ?? 0) * 3600 + Number(match[3] ?? 0) * 60 + Number(match[4] ?? 0)
  if (seconds > 0) return { kind: 'session', usedPercent: 100, resetsAt: Date.now() + seconds * 1000 }
}

const key = (engine: string) => 'local-quota.' + engine
export function recordQuota(store: Store, engine: string, windows: UsageWindow[]) {
  if (!windows.length) return
  const updatedAt = Date.now()
  const old = store.getSetting<EngineUsage | null>(key(engine), null)
  const previous =
    old?.windows.filter((w) => w.resetsAt && w.resetsAt > updatedAt && !windows.some((n) => n.kind === w.kind)) ?? []
  store.setSetting(key(engine), { engine, status: 'ok', updatedAt, windows: [...windows, ...previous] })
}
export function localQuotas(store: Store): EngineUsage[] {
  return ENGINES.map((engine) => {
    const reading = store.getSetting<EngineUsage | null>(key(engine), null)
    const windows = reading?.windows.filter((w) => w.resetsAt && w.resetsAt > Date.now())
    return reading && windows?.length ? { ...reading, windows } : { engine, status: 'unavailable', windows: [] }
  })
}
