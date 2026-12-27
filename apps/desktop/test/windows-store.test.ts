import { readFileSync } from 'node:fs'
import { defaultDesktopOptions } from '@pitter/protocol'
import { afterEach, expect, test, vi } from 'vitest'
import { menuTemplate } from '../src/menu.js'
import { trayTemplate } from '../src/tray.js'
import { startUpdates } from '../src/updates.js'

vi.mock('../src/main.js', () => ({}))
vi.mock('electron', () => ({ app: { getPath: () => 'unused', getVersion: () => '1.0.0' } }))

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test.each([true, false])('Windows Store = %s controls self-update timers, menus and news', async (windowsStore) => {
  vi.stubGlobal(
    'process',
    Object.create(process, { windowsStore: { value: windowsStore }, platform: { value: 'win32' } }),
  )
  vi.useFakeTimers()
  const feed = vi.fn(async () => Response.json([]))
  vi.stubGlobal('fetch', feed)
  const getWindow = vi.fn(() => undefined)
  const update = startUpdates(
    false,
    () => ({ ...defaultDesktopOptions, automaticUpdateMode: 'notify' }),
    vi.fn(),
    getWindow,
  )
  expect(!!update).toBe(!windowsStore)
  expect(!!update?.rollback).toBe(!windowsStore)
  const menu = JSON.stringify(menuTemplate(vi.fn(), false, { update }))
  const tray = JSON.stringify(trayTemplate({ ko: false, open: vi.fn(), quit: vi.fn(), update }, []))
  expect(menu.includes('Check for Updates')).toBe(!windowsStore)
  expect(menu.includes('Open Previous Installer')).toBe(!windowsStore)
  expect(tray.includes('Check for Updates')).toBe(!windowsStore)
  await vi.advanceTimersByTimeAsync(15000)
  expect(feed).toHaveBeenCalledTimes(windowsStore ? 0 : 1)
  if (windowsStore) {
    expect(vi.getTimerCount()).toBe(0)
    expect(getWindow).not.toHaveBeenCalled()
  }
})

test('the Store entry forces remote mode even when local hosting was requested', async () => {
  const env = { PITTER_REMOTE: '0' }
  vi.stubGlobal('process', Object.create(process, { windowsStore: { value: true }, env: { value: env } }))
  await import('../src/entry.js')
  expect(env.PITTER_REMOTE).toBe('1')
})

test.each([
  ['StoreLogo', 50, 50],
  ['Square44x44Logo', 44, 44],
  ['Square150x150Logo', 150, 150],
  ['Wide310x150Logo', 310, 150],
] as const)('ships the required %s PNG at its native size', (name, width, height) => {
  const png = readFileSync(new URL(`../build/appx/${name}.png`, import.meta.url))
  expect(png.toString('hex', 0, 8)).toBe('89504e470d0a1a0a')
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([width, height])
})
