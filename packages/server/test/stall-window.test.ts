import { expect, test } from 'vitest'
import { StallWindow } from '../src/diagnostics/stall-window.js'
import type { SyncCall } from '../src/diagnostics/sync-calls.js'

const startWall = Date.UTC(2027, 0, 1)
const fsCall: SyncCall = { source: 'fs', label: 'readFileSync', overlapMs: 700 }
const sqliteCall: SyncCall = { source: 'sqlite', label: 'exec', overlapMs: 900 }

function simulate(fixed = true) {
  let sample = { now: 10_000, wall: startWall, cpu: 200 }
  const window = new StallWindow(sample, fixed)
  function advance(gapMs = 0, options: { cpuMs?: number; wallMs?: number; sync?: SyncCall; sleep?: boolean } = {}) {
    const elapsed = window.delay + gapMs
    sample = {
      now: sample.now + elapsed,
      wall: sample.wall + (options.wallMs ?? elapsed),
      cpu: sample.cpu + (options.cpuMs ?? 0),
    }
    return window.tick(sample, options.sync, options.sleep)
  }

  function closeWindow() {
    for (let ticks = 0; ticks < 120; ticks++) {
      const result = advance()
      if (result) return result
    }
    throw new Error('No stall window closed')
  }

  return { window, advance, closeWindow }
}

test('closes at 60 seconds, returns quiet summaries and resets after each window', () => {
  const { window, advance, closeWindow } = simulate()
  expect(window.delay).toBe(500)
  for (let i = 0; i < 119; i++) expect(advance()).toBeUndefined()
  const busy = advance(0, { cpuMs: 5 })
  expect(busy).toEqual({
    report: true,
    summary: {
      maxGapMs: 0,
      maxGapCpuMs: 0,
      stallsSeen: 0,
      stalledMsSeen: 0,
      cpuMs: 5,
      uncountedMaxGapMs: 0,
      idleTickMaxCpuMs: 0,
    },
  })
  expect(closeWindow()).toEqual({ report: false, summary: { ...busy?.summary, cpuMs: 0 } })
  expect(window.delay).toBe(500)
})

test.each([
  { delay: 99, report: false, stalls: 0, long: false },
  { delay: 100, report: true, stalls: 0, long: false },
  { delay: 249, report: true, stalls: 0, long: false },
  { delay: 250, report: true, stalls: 1, long: false },
  { delay: 999, report: true, stalls: 1, long: false },
  { delay: 1_000, report: true, stalls: 1, long: true },
])('applies the reporting, stall and attribution thresholds at $delay ms', ({ delay, report, stalls, long }) => {
  const { advance, closeWindow } = simulate()
  expect(advance(delay, { cpuMs: 1, sync: fsCall })).toBeUndefined()
  const result = closeWindow()

  expect(result.report).toBe(report)
  expect(result.summary).toMatchObject({
    maxGapMs: delay,
    maxGapCpuMs: 1,
    stallsSeen: stalls,
    stalledMsSeen: stalls ? delay : 0,
    cpuMs: 1,
  })
  if (long) {
    expect(result.summary.longGapStartedAt).toBe(startWall + 500)
    expect(result.summary.longGapSyncCall).toEqual(fsCall)
  } else {
    expect(result.summary).not.toHaveProperty('longGapStartedAt')
    expect(result.summary).not.toHaveProperty('longGapSyncCall')
  }
})

test('counts a 60-second delay and starts a fresh window at the delayed tick', () => {
  const { advance } = simulate()
  expect(advance(60_000, { cpuMs: 4, sync: fsCall, sleep: false })).toMatchObject({
    report: true,
    summary: {
      maxGapMs: 60_000,
      maxGapCpuMs: 4,
      stallsSeen: 1,
      stalledMsSeen: 60_000,
      cpuMs: 4,
      uncountedMaxGapMs: 0,
      maxGapSleepOverlap: false,
      longGapStartedAt: startWall + 500,
      longGapSyncCall: fsCall,
    },
  })
  for (let i = 0; i < 119; i++) expect(advance()).toBeUndefined()
  expect(advance()).toMatchObject({ report: false, summary: { maxGapMs: 0, stallsSeen: 0 } })
})

test('separates delays over 60 seconds and leaves sleep status absent when unavailable', () => {
  const { advance } = simulate()
  const result = advance(60_001, { cpuMs: 1_000, sync: fsCall })
  expect(result).toEqual({
    report: false,
    summary: {
      maxGapMs: 0,
      maxGapCpuMs: 0,
      stallsSeen: 0,
      stalledMsSeen: 0,
      cpuMs: 0,
      uncountedMaxGapMs: 60_001,
      idleTickMaxCpuMs: 0,
    },
  })
})

test('preserves the largest counted stall and its own sync attribution across sleep and smaller gaps', () => {
  const { advance, closeWindow } = simulate()
  advance(1_100, { cpuMs: 5, sync: fsCall, sleep: false })
  advance(1_200, { cpuMs: 3, sync: sqliteCall, sleep: false })
  advance(1_150, { cpuMs: 2, sync: fsCall, sleep: false })
  advance(1_500, { cpuMs: 20, sync: fsCall, sleep: true })
  expect(closeWindow()).toEqual({
    report: true,
    summary: {
      maxGapMs: 1_200,
      maxGapCpuMs: 3,
      stallsSeen: 3,
      stalledMsSeen: 3_450,
      cpuMs: 10,
      uncountedMaxGapMs: 1_500,
      idleTickMaxCpuMs: 0,
      maxGapSleepOverlap: true,
      longGapStartedAt: startWall + 2_100,
      longGapSyncCall: sqliteCall,
    },
  })
})

test('clears sync attribution when a bigger stall has no recorded synchronous call', () => {
  const { advance, closeWindow } = simulate()
  advance(1_000, { sync: fsCall })
  advance(1_200)
  const { summary } = closeWindow()
  expect(summary.longGapStartedAt).toBe(startWall + 2_000)
  expect(summary).not.toHaveProperty('longGapSyncCall')
})

test('uses wall time for sleep when the monotonic clock pauses', () => {
  const { advance, closeWindow } = simulate()
  advance(0, { wallMs: 120_500, sleep: true })
  expect(closeWindow()).toMatchObject({
    report: false,
    summary: {
      stallsSeen: 0,
      maxGapMs: 0,
      uncountedMaxGapMs: 120_000,
      maxGapSleepOverlap: true,
    },
  })
})

test('describes the sleep overlap of the largest observed delay', () => {
  const { advance, closeWindow } = simulate()
  advance(1_000, { sleep: true })
  advance(1_100, { sleep: false })
  expect(closeWindow()).toMatchObject({
    report: true,
    summary: { maxGapMs: 1_100, uncountedMaxGapMs: 1_000, maxGapSleepOverlap: false },
  })
})

test('slows the cadence after 30 quiet seconds and wakes at exactly one percent CPU', () => {
  const { window, advance, closeWindow } = simulate(false)
  for (let i = 0; i < 59; i++) advance()
  expect(window.delay).toBe(500)
  advance()
  expect(window.delay).toBe(2_000)
  advance(0, { cpuMs: 19 })
  expect(window.delay).toBe(2_000)
  advance(0, { cpuMs: 20 })
  expect(window.delay).toBe(500)
  expect(closeWindow()).toMatchObject({
    report: true,
    summary: { maxGapMs: 0, cpuMs: 39, idleTickMaxCpuMs: 20, stallsSeen: 0 },
  })
})

test('measures lateness against the slower idle deadline and wakes at the reporting threshold', () => {
  const { window, advance, closeWindow } = simulate(false)
  for (let i = 0; i < 60; i++) advance()
  expect(window.delay).toBe(2_000)
  advance(99)
  expect(window.delay).toBe(2_000)
  advance(100)
  expect(window.delay).toBe(500)
  expect(closeWindow()).toMatchObject({ report: true, summary: { maxGapMs: 100, stallsSeen: 0 } })
})

test('resumes fast ticks after sleep without treating sleep as idle CPU activity', () => {
  const { window, advance, closeWindow } = simulate(false)
  for (let i = 0; i < 60; i++) advance()
  expect(window.delay).toBe(2_000)
  advance(0, { cpuMs: 60, wallMs: 4_000, sleep: true })
  expect(window.delay).toBe(500)
  expect(closeWindow()).toMatchObject({
    report: false,
    summary: { maxGapMs: 0, cpuMs: 0, idleTickMaxCpuMs: 0, uncountedMaxGapMs: 2_000 },
  })
})
