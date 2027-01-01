import { appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { isMainThread } from 'node:worker_threads'
import { StallWindow, type Sample } from './stall-window.js'
import { longestSyncCall, resetSyncCalls } from './sync-calls.js'

type SleepListener = {
  (event: 'suspend', listener: () => void): unknown
  (event: 'resume', listener: () => void): unknown
}

export type SleepEvents = { on: SleepListener; removeListener: SleepListener }

type Options = {
  dataDir: string
  log: (line: string) => void
  sleepEvents?: SleepEvents
}

type Destination = {
  log: Options['log']
  probeFile: string
}

function readSample(): Sample {
  const { user, system } = process.threadCpuUsage?.() ?? process.cpuUsage()
  return { now: performance.now(), wall: Date.now(), cpu: (user + system) / 1_000 }
}

function histogramStats(histogram: ReturnType<typeof monitorEventLoopDelay>) {
  const samples = histogram.count
  const stats = {
    p50: samples ? histogram.percentile(50) / 1_000_000 : 0,
    p99: samples ? histogram.percentile(99) / 1_000_000 : 0,
    max: histogram.max / 1_000_000,
    samples,
  }
  histogram.reset()
  return stats
}

class EventLoopStall {
  private readonly window: StallWindow
  private readonly histogram = monitorEventLoopDelay({ resolution: 10 })
  private readonly destinations = new Set<Destination>()
  private timer?: ReturnType<typeof setTimeout>
  private previousTick: number
  private sleepSources = 0
  private suspendedAt?: number
  private resumedAt?: number

  constructor(private readonly probe: boolean) {
    const initial = readSample()
    this.previousTick = initial.now
    this.window = new StallWindow(initial, probe)
    this.histogram.enable()
    this.schedule()
  }

  get idle() {
    return this.destinations.size === 0
  }

  add({ dataDir, log, sleepEvents }: Options) {
    const destination = { log, probeFile: join(dataDir, 'event-loop-delay.ndjson') }
    if (sleepEvents) this.listenForSleep(sleepEvents)
    this.destinations.add(destination)
    return () => {
      if (!this.destinations.delete(destination) || !sleepEvents) return
      if (--this.sleepSources === 0) {
        this.suspendedAt = undefined
        this.resumedAt = undefined
      }
      sleepEvents.removeListener('suspend', this.suspend)
      sleepEvents.removeListener('resume', this.resume)
    }
  }

  stop() {
    clearTimeout(this.timer)
    this.histogram.disable()
    resetSyncCalls(Infinity)
  }

  private suspend = () => {
    this.suspendedAt ??= performance.now()
  }

  private resume = () => {
    this.suspendedAt = undefined
    this.resumedAt = performance.now()
  }

  private listenForSleep(sleepEvents: SleepEvents) {
    sleepEvents.on('suspend', this.suspend)
    try {
      sleepEvents.on('resume', this.resume)
    } catch (error) {
      sleepEvents.removeListener('suspend', this.suspend)
      throw error
    }
    this.sleepSources++
  }

  private sleepOverlap(now: number): boolean | undefined {
    if (this.sleepSources === 0) return undefined
    const overlap =
      (this.suspendedAt !== undefined && this.suspendedAt <= now) ||
      (this.resumedAt !== undefined && this.resumedAt >= this.previousTick)
    this.resumedAt = undefined
    return overlap
  }

  private schedule() {
    const delay = this.window.delay
    resetSyncCalls(performance.now() + delay)
    this.timer = setTimeout(() => this.tick(), delay).unref()
  }

  private tick() {
    const sample = readSample()
    const previousDelay = this.window.delay
    const result = this.window.tick(sample, longestSyncCall(), this.sleepOverlap(sample.now))
    if (this.window.delay > previousDelay) this.histogram.disable()
    if (this.window.delay < previousDelay) this.histogram.enable()
    this.previousTick = sample.now
    this.schedule()
    if (!result) return
    const histogram = histogramStats(this.histogram)
    if (this.probe) {
      const line = `${JSON.stringify(histogram)}\n`
      for (const { probeFile } of this.destinations) {
        void appendFile(probeFile, line, { mode: 0o600 }).catch(() => {})
      }
    }
    if (result.report) {
      const line = JSON.stringify({ event: 'event-loop-stall', ...result.summary, histogram })
      for (const { log } of this.destinations) log(line)
    }
  }
}

let active: EventLoopStall | undefined

function stopIfIdle(monitor: EventLoopStall) {
  if (active !== monitor || !monitor.idle) return
  active = undefined
  monitor.stop()
}

export function startEventLoopStall(options: Options): () => void {
  if (!isMainThread) return () => {}
  const monitor = (active ??= new EventLoopStall(process.env.PITTER_EVENT_LOOP_DELAY_PROBE === '1'))
  try {
    const detach = monitor.add(options)
    return () => {
      try {
        detach()
      } finally {
        stopIfIdle(monitor)
      }
    }
  } catch (error) {
    stopIfIdle(monitor)
    throw error
  }
}
