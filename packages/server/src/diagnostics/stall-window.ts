import type { SyncCall } from './sync-calls.js'

const TICK_MS = 500
const IDLE_TICK_MS = 2_000
const IDLE_AFTER_MS = 30_000
const WINDOW_MS = 60_000
const REPORTABLE_GAP_MS = 100
const STALL_MS = 250
const LONG_GAP_MS = 1_000
const MAX_COUNTED_GAP_MS = 60_000
const BUSY_CPU_SHARE = 0.01

export type Sample = { now: number; wall: number; cpu: number }

type StallSummary = {
  maxGapMs: number
  maxGapCpuMs: number
  stallsSeen: number
  stalledMsSeen: number
  cpuMs: number
  uncountedMaxGapMs: number
  idleTickMaxCpuMs: number
  maxGapSleepOverlap?: boolean
  longGapStartedAt?: number
  longGapSyncCall?: SyncCall
}

function emptySummary(): StallSummary {
  return {
    maxGapMs: 0,
    maxGapCpuMs: 0,
    stallsSeen: 0,
    stalledMsSeen: 0,
    cpuMs: 0,
    uncountedMaxGapMs: 0,
    idleTickMaxCpuMs: 0,
  }
}

export class StallWindow {
  delay = TICK_MS
  private previous: Sample
  private lastActiveAt: number
  private windowStartedAt: number
  private summary = emptySummary()
  private busyTickSeen = false

  constructor(
    initial: Sample,
    private readonly fixed: boolean,
  ) {
    this.previous = initial
    this.lastActiveAt = initial.now
    this.windowStartedAt = initial.now
  }

  tick(
    sample: Sample,
    sync: SyncCall | undefined,
    sleep: boolean | undefined,
  ): { report: boolean; summary: StallSummary } | undefined {
    const elapsed = sample.now - this.previous.now
    // On platforms where the monotonic clock pauses during sleep, the wall clock captures the gap.
    const gapElapsed = sleep ? Math.max(elapsed, sample.wall - this.previous.wall) : elapsed
    const gapMs = Math.max(0, gapElapsed - this.delay)
    const cpuMs = sample.cpu - this.previous.cpu
    const uncounted = sleep === true || gapMs > MAX_COUNTED_GAP_MS
    const busy = !uncounted && elapsed > 0 && cpuMs >= elapsed * BUSY_CPU_SHARE
    const summary = this.summary
    const largestGap = Math.max(summary.maxGapMs, summary.uncountedMaxGapMs)

    if (gapMs > largestGap || (gapMs === largestGap && summary.maxGapSleepOverlap === undefined)) {
      if (sleep === undefined) delete summary.maxGapSleepOverlap
      else summary.maxGapSleepOverlap = sleep
    }

    if (uncounted) {
      summary.uncountedMaxGapMs = Math.max(summary.uncountedMaxGapMs, gapMs)
    } else {
      this.recordCountedTick(gapMs, cpuMs, sync)
      this.busyTickSeen ||= busy
    }

    if (busy || uncounted || gapMs >= REPORTABLE_GAP_MS) this.lastActiveAt = sample.now
    if (!this.fixed) this.delay = sample.now - this.lastActiveAt >= IDLE_AFTER_MS ? IDLE_TICK_MS : TICK_MS
    this.previous = sample

    if (sample.now - this.windowStartedAt < WINDOW_MS) return undefined
    const report = this.busyTickSeen || summary.maxGapMs >= REPORTABLE_GAP_MS
    this.summary = emptySummary()
    this.busyTickSeen = false
    this.windowStartedAt = sample.now
    return { report, summary }
  }

  private recordCountedTick(gapMs: number, cpuMs: number, sync: SyncCall | undefined): void {
    const summary = this.summary
    summary.cpuMs += cpuMs
    if (this.delay === IDLE_TICK_MS) summary.idleTickMaxCpuMs = Math.max(summary.idleTickMaxCpuMs, cpuMs)
    if (gapMs >= STALL_MS) {
      summary.stallsSeen++
      summary.stalledMsSeen += gapMs
    }
    if (gapMs <= summary.maxGapMs) return
    summary.maxGapMs = gapMs
    summary.maxGapCpuMs = cpuMs
    if (gapMs < LONG_GAP_MS) return
    summary.longGapStartedAt = this.previous.wall + this.delay
    if (sync) {
      const { source, label, overlapMs } = sync
      summary.longGapSyncCall = { source, label, overlapMs }
    } else {
      delete summary.longGapSyncCall
    }
  }
}
