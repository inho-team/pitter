import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defaultDesktopOptions as options } from '@pitter/protocol'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { updateSchedule } from '../src/update-schedule.js'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
let dir: string
let file: string
let now: number
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pitter-schedule-'))
  file = join(dir, 'update-check.json')
  now = 1_800_000_000_000
})
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }))
/** What a newly started app sees. */
const open = () => updateSchedule(file, () => now)
/** The time until the next check, looked at minute by minute. */
function wait(s: ReturnType<typeof open>, o = options) {
  const from = now
  while (!s.due(o, '1.0.0')) now += MINUTE
  const took = now - from
  now = from
  return took
}

test('checks at once the first time and then once a day, also after a restart', () => {
  expect(open().due(options, '1.0.0')).toBe(true)
  open().note({ ok: true }, 'stable')
  expect(wait(open())).toBe(24 * HOUR)
  expect(wait(open(), { ...options, updateCheckInterval: 'sixHours' })).toBe(6 * HOUR)
  expect(wait(open(), { ...options, updateCheckInterval: 'hourly' })).toBe(HOUR)
})

test('waits longer after each failure and returns to normal after a success', () => {
  const waits = [1, 2, 3, 4].map(() => {
    open().note({ ok: false }, 'stable')
    return wait(open())
  })
  expect(waits).toEqual([15 * MINUTE, HOUR, 6 * HOUR, 6 * HOUR])
  open().note({ ok: true }, 'stable')
  expect(wait(open())).toBe(24 * HOUR)
})

test('a version found before is looked up once more after a restart, until it is installed', () => {
  const first = open()
  first.note({ ok: true, pending: '2.0.0' }, 'stable')
  expect(first.due(options, '1.0.0')).toBe(false)
  const next = open()
  expect(next.due(options, '1.0.0')).toBe(true)
  expect(open().due(options, '2.0.0')).toBe(false)
  next.note({ ok: false }, 'stable')
  expect(next.due(options, '1.0.0')).toBe(false)
  expect(open().due(options, '1.0.0')).toBe(true)
})

test('another track, a clock set back or a damaged file does not hold a check back', () => {
  open().note({ ok: true }, 'stable')
  expect(open().due({ ...options, updateTrack: 'nightly' }, '1.0.0')).toBe(true)
  now -= HOUR
  expect(open().due(options, '1.0.0')).toBe(true)
  for (const text of ['', 'null', '{}', '{"checkedAt":1,"failures":-1,"track":"stable"}']) {
    writeFileSync(file, text)
    expect(open().due(options, '1.0.0')).toBe(true)
  }
})

test('saves only the time, the result, the track and a version', () => {
  open().note({ ok: true, pending: '2.0.0' }, 'stable')
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
    ok: true,
    checkedAt: now,
    track: 'stable',
    failures: 0,
    pending: '2.0.0',
  })
})
