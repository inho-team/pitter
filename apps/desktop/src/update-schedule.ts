import type { DesktopOptions, DesktopUpdate } from '@pitter/protocol'
import { readFileSync } from 'node:fs'
import { writeJsonAtomic } from './atomic-json.js'
import { timedChecksOff } from './env.js'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const EVERY: Record<NonNullable<DesktopOptions['updateCheckInterval']>, number> = {
  hourly: HOUR,
  sixHours: 6 * HOUR,
  daily: 24 * HOUR,
}
/** Waits after one, two, and three or more failures in a row. */
const RETRY = [15 * MINUTE, HOUR, 6 * HOUR]
/** How often to look whether a check is due. Looking sends nothing. */
const LOOK_EVERY = 5 * MINUTE

/** The outcome of one check. pending is a newer version that was found. */
export type Checked = { ok: boolean; pending?: string | undefined }
type Saved = Checked & { checkedAt: number; track: DesktopOptions['updateTrack']; failures: number }

/** Remembers the last update check, so that reopening Pitter does not ask again before it is time. */
export function updateSchedule(file: string, now: () => number = Date.now) {
  let last = read(file)
  let checkedNow = false
  return {
    due({ updateTrack, updateCheckInterval = 'daily' }: DesktopOptions, current: string): boolean {
      if (!last || last.track !== updateTrack || last.checkedAt > now()) return true
      // The offer itself is not saved. Ask once after a restart to show it again.
      if (!checkedNow && last.pending && last.pending !== current) return true
      const wait = last.failures ? RETRY[Math.min(last.failures, RETRY.length) - 1]! : EVERY[updateCheckInterval]
      return now() - last.checkedAt >= wait
    },
    note({ ok, pending }: Checked, track: DesktopOptions['updateTrack']): void {
      checkedNow = true
      // A failure does not withdraw a version that was found before.
      const kept = ok ? pending : last?.track === track ? last.pending : undefined
      last = {
        ok,
        checkedAt: now(),
        track,
        failures: ok ? 0 : (last?.failures ?? 0) + 1,
        ...(kept ? { pending: kept } : {}),
      }
      try {
        writeJsonAtomic(file, last)
      } catch {
        // Without the file, the next start only checks sooner.
      }
    },
  }
}

/** Starts the timers of automatic checks and returns the look that they take. */
export function lookForUpdates({
  schedule,
  options,
  news,
  check,
  version,
}: {
  schedule: ReturnType<typeof updateSchedule>
  options: () => DesktopOptions
  news: () => DesktopUpdate | undefined
  check: ((manual: boolean) => Promise<void>) & { refresh: () => void }
  version: () => string
}): () => Promise<void> {
  async function look() {
    if (timedChecksOff() || options().automaticUpdateMode === 'off') return
    if (schedule.due(options(), version())) return check(false)
    // Between checks, offer a postponed version again once its time is over.
    const until = news()?.snoozedUntil
    if (until && Date.parse(until) <= Date.now()) check.refresh()
  }
  setTimeout(() => void look(), 15_000).unref()
  setInterval(() => void look(), LOOK_EVERY).unref()
  return look
}

function read(file: string): Saved | undefined {
  try {
    const x = JSON.parse(readFileSync(file, 'utf8')) as Partial<Saved> | null
    if (!x || !Number.isFinite(x.checkedAt) || !Number.isInteger(x.failures) || x.failures! < 0) return undefined
    if (x.track !== 'stable' && x.track !== 'nightly') return undefined
    return {
      ok: x.failures === 0,
      checkedAt: x.checkedAt!,
      track: x.track,
      failures: x.failures!,
      ...(typeof x.pending === 'string' ? { pending: x.pending } : {}),
    }
  } catch {
    return undefined
  }
}
