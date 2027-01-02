import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { defaultDesktopOptions, type DesktopOptions, type DesktopUpdate } from '@pitter/protocol'
import type { SplashStep } from '../src/splash.js'
import { CHECK_MS, STALL_MS, updateAtStart } from '../src/startup-update.js'

vi.mock('electron', () => ({}))
beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

function start({
  mode = 'install' as DesktopOptions['automaticUpdateMode'],
  held = async () => false,
}: { mode?: DesktopOptions['automaticUpdateMode']; held?: () => Promise<boolean> } = {}) {
  const steps: SplashStep[] = []
  const found = Promise.withResolvers<void>()
  const quit = Promise.withResolvers<void>()
  let tell: ((news: DesktopUpdate | undefined) => void) | undefined
  let skip = () => {}
  let wanted: (() => Promise<boolean>) | undefined
  const check = vi.fn(() => found.promise)
  const install = vi.fn((ask: () => Promise<boolean>) => ((wanted = ask), quit.promise))
  let opened = false
  const done = updateAtStart({
    options: () => ({ ...defaultDesktopOptions, automaticUpdateMode: mode }),
    view: { show: (s) => void steps.push(s), onSkip: (run) => void (skip = run) },
    held,
    check,
    install,
    watch: (next) => (tell = next),
  }).then(() => (opened = true))
  return {
    steps,
    check,
    install,
    done,
    found: found.resolve,
    quit: quit.resolve,
    skip: () => skip(),
    wanted: () => wanted!(),
    watched: () => !!tell,
    opened: () => opened,
    news: (phase: DesktopUpdate['phase'], progress?: number) =>
      tell?.({ version: '1.1.0', ready: false, notes: [], phase, ...(progress === undefined ? {} : { progress }) }),
    pass: (ms: number) => vi.advanceTimersByTimeAsync(ms),
  }
}

test.each(['off', 'notify', 'auto'] as const)('with updates on "%s" Pitter opens without checking', async (mode) => {
  const s = start({ mode })
  await s.done
  expect([s.check.mock.calls.length, s.steps]).toEqual([0, []])
})

test('something still running from earlier, or not knowing, holds the installation back', async () => {
  const running = start({ held: async () => true })
  const unknown = start({ held: () => Promise.reject(Error('no answer')) })
  await Promise.all([running.done, unknown.done])
  expect([running.check.mock.calls.length, unknown.check.mock.calls.length]).toEqual([0, 0])
})

test('without a new version or a connection Pitter opens as soon as the check ends', async () => {
  const s = start()
  await s.pass(100)
  s.found()
  s.quit()
  await s.done
  expect(s.steps).toEqual([{ step: 'checking' }, { step: 'starting' }])
  expect(s.watched()).toBe(false)
})

test('a check without an answer is not waited for and installs nothing later', async () => {
  const s = start()
  await s.pass(CHECK_MS - 1)
  expect(s.opened()).toBe(false)
  await s.pass(1)
  expect(s.opened()).toBe(true)
  s.found()
  await s.pass(0)
  expect(s.install).not.toHaveBeenCalled()
})

test('the download shows its progress and is followed by the installation', async () => {
  const s = start()
  await s.pass(0)
  s.news('available')
  s.news('downloading', 0)
  await s.pass(STALL_MS - 1)
  s.news('downloading', 40)
  await s.pass(STALL_MS - 1)
  s.news('verified')
  s.found()
  await s.pass(0)
  expect(await s.wanted()).toBe(true)
  s.news('installing')
  // Copying the app may take long, so it has no limit.
  await s.pass(10 * STALL_MS)
  expect(s.opened()).toBe(false)
  expect(s.steps).toEqual([
    { step: 'checking' },
    { step: 'downloading', version: '1.1.0', progress: 0 },
    { step: 'downloading', version: '1.1.0', progress: 40 },
    { step: 'installing' },
  ])
  s.quit()
  await s.done
})

test('a download that stands still does not keep Pitter closed', async () => {
  const s = start()
  await s.pass(0)
  s.news('downloading', 10)
  await s.pass(STALL_MS)
  expect(s.opened()).toBe(true)
})

test('skipping opens Pitter and takes back an installation that is being prepared', async () => {
  const downloading = start()
  await downloading.pass(0)
  downloading.news('downloading', 10)
  downloading.skip()
  await downloading.done
  downloading.found()
  await downloading.pass(0)
  expect(downloading.install).not.toHaveBeenCalled()

  const installing = start()
  await installing.pass(0)
  installing.found()
  await installing.pass(0)
  installing.news('installing')
  installing.skip()
  await installing.done
  expect(await installing.wanted()).toBe(false)
})
