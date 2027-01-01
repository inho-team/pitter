import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { startEventLoopStall, type SleepEvents } from '../src/diagnostics/event-loop-stall.js'

const { createHistogram, histogram } = vi.hoisted(() => {
  const histogram = {
    enable: vi.fn(),
    disable: vi.fn(),
    reset: vi.fn(),
    percentile: vi.fn((percentile: number) => (percentile === 50 ? 10_000_000 : 13_000_000)),
    count: 100,
    max: 15_000_000,
  }
  return { histogram, createHistogram: vi.fn(() => histogram) }
})

vi.mock('node:perf_hooks', async (original) => ({
  ...(await original<typeof import('node:perf_hooks')>()),
  monitorEventLoopDelay: createHistogram,
}))

let dataDir: string
let probeFile: string
let stops: (() => void)[]

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'pitter-stall-'))
  probeFile = join(dataDir, 'event-loop-delay.ndjson')
  stops = []
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] })
  vi.stubEnv('PITTER_EVENT_LOOP_DELAY_PROBE', '0')
  vi.spyOn(process, 'threadCpuUsage').mockImplementation(() => ({ user: performance.now() * 100, system: 0 }))
})

afterEach(() => {
  for (const stop of stops) stop()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.useRealTimers()
  rmSync(dataDir, { recursive: true, force: true })
})

function start(sleepEvents?: SleepEvents) {
  const log = vi.fn<(line: string) => void>()
  const stop = startEventLoopStall({ dataDir, log, sleepEvents })
  stops.push(stop)
  return { log, stop }
}

test('shares a timer and stops it when the final server closes', () => {
  const first = start()
  const second = start()
  expect(vi.getTimerCount()).toBe(1)
  expect(createHistogram).toHaveBeenCalledExactlyOnceWith({ resolution: 10 })

  first.stop()
  vi.advanceTimersByTime(60_000)
  expect(first.log).not.toHaveBeenCalled()
  expect(second.log).toHaveBeenCalledOnce()
  expect(JSON.parse(second.log.mock.calls[0]![0])).toMatchObject({
    event: 'event-loop-stall',
    histogram: { p50: 10, p99: 13, max: 15, samples: 100 },
  })
  expect(existsSync(probeFile)).toBe(false)

  second.stop()
  expect(vi.getTimerCount()).toBe(0)
  expect(histogram.disable).toHaveBeenCalledOnce()
})

test('pauses histogram collection at idle cadence and resumes when CPU becomes busy', () => {
  const cpu = vi.mocked(process.threadCpuUsage)
  cpu.mockReturnValue({ user: 0, system: 0 })
  start()
  vi.advanceTimersByTime(32_000)
  expect(histogram.disable).toHaveBeenCalledOnce()

  cpu.mockReturnValue({ user: 200_000, system: 0 })
  vi.advanceTimersByTime(2_000)
  expect(histogram.enable).toHaveBeenCalledTimes(2)
})

test('excludes a gap that overlaps sleep and unsubscribes on stop', () => {
  const power = new EventEmitter()
  const { log, stop } = start(power)
  vi.advanceTimersByTime(59_500)
  power.emit('suspend')
  const clock = performance.now.bind(performance)
  vi.spyOn(performance, 'now').mockImplementation(() => clock() + 1_500)
  vi.setSystemTime(Date.now() + 1_500)
  power.emit('resume')
  vi.advanceTimersByTime(500)

  expect(log).toHaveBeenCalledOnce()
  expect(JSON.parse(log.mock.calls[0]![0])).toMatchObject({
    stallsSeen: 0,
    uncountedMaxGapMs: 1_500,
    maxGapSleepOverlap: true,
  })
  stop()
  expect(power.eventNames()).toEqual([])
})

test('appends a histogram per window in probe mode even when no stall report is due', async () => {
  vi.stubEnv('PITTER_EVENT_LOOP_DELAY_PROBE', '1')
  vi.mocked(process.threadCpuUsage).mockReturnValue({ user: 0, system: 0 })
  const { log } = start()
  const line = '{"p50":10,"p99":13,"max":15,"samples":100}\n'

  vi.advanceTimersByTime(60_000)
  await vi.waitFor(() => expect(readFileSync(probeFile, 'utf8')).toBe(line))
  vi.advanceTimersByTime(60_000)
  await vi.waitFor(() => expect(readFileSync(probeFile, 'utf8')).toBe(line.repeat(2)))

  expect(log).not.toHaveBeenCalled()
  expect(histogram.disable).not.toHaveBeenCalled()
  expect(histogram.reset).toHaveBeenCalledTimes(2)
})

test('cleans up the sampler if registration fails during startup', () => {
  const power = new EventEmitter()
  const on = power.on.bind(power)
  vi.spyOn(power, 'on').mockImplementation((event, listener) => {
    if (event === 'resume') throw new Error('Sleep subscription failed.')
    return on(event, listener)
  })
  expect(() => start(power)).toThrow('Sleep subscription failed.')
  expect(power.eventNames()).toEqual([])
  expect(vi.getTimerCount()).toBe(0)
  expect(histogram.disable).toHaveBeenCalledOnce()

  start()
  expect(vi.getTimerCount()).toBe(1)
})
