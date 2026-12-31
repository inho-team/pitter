import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { defaultDesktopOptions, type DesktopOptions, type DesktopUpdate } from '@pitter/protocol'
import { unattendedUpdate, unsaved, unused } from '../src/unattended-update.js'

const fake = vi.hoisted(() => ({
  dir: '',
  idle: 0,
  audible: false,
}))
vi.mock('electron', () => ({
  app: { getPath: () => fake.dir },
  powerMonitor: { getSystemIdleTime: () => fake.idle },
  webContents: { getAllWebContents: () => [{ isCurrentlyAudible: () => fake.audible }] },
}))
beforeEach(() => {
  Object.assign(fake, { dir: mkdtempSync(join(tmpdir(), 'pitter-unattended-')), idle: 600, audible: false })
})
afterEach(() => {
  vi.useRealTimers()
  rmSync(fake.dir, { recursive: true, force: true })
})

const windowThat = (answer: () => Promise<unknown>) =>
  ({ isDestroyed: () => false, webContents: { executeJavaScript: answer } }) as unknown as Electron.BrowserWindow

test('the computer is unused only after ten quiet minutes with nothing to lose', async () => {
  const saved = () => windowThat(async () => false)
  const calm = async () => false
  expect(await unused(saved, calm)).toBe(true)
  expect(await unused(() => undefined, calm)).toBe(true)
  expect(await unused(saved, async () => true)).toBe(false)
  expect(await unused(() => windowThat(async () => true), calm)).toBe(false)
  fake.audible = true
  expect(await unused(saved, calm)).toBe(false)
  fake.audible = false
  fake.idle = 599
  expect(await unused(saved, calm)).toBe(false)
})

test('a screen that fails or does not answer counts as unsaved', async () => {
  expect(await unsaved(windowThat(() => Promise.reject(Error('gone'))))).toBe(true)
  vi.useFakeTimers()
  const asked = unsaved(windowThat(() => new Promise(() => {})))
  await vi.advanceTimersByTimeAsync(5000)
  expect(await asked).toBe(true)
})

function setup({
  mode = 'install' as DesktopOptions['automaticUpdateMode'],
  ...over
}: { mode?: DesktopOptions['automaticUpdateMode'] } & Partial<DesktopUpdate> = {}) {
  const news: DesktopUpdate = { version: '1.1.0', ready: true, notes: [], phase: 'verified', ...over }
  const free = vi.fn(async () => true)
  const install = vi.fn(async (_version: string, still: () => Promise<boolean>) => (await still(), true))
  const start = () =>
    unattendedUpdate({
      options: () => ({ ...defaultDesktopOptions, automaticUpdateMode: mode }),
      news: () => news,
      free,
      install,
    })
  return { news, free, install, start, tick: start() }
}

test.each([
  ['the setting only downloads', { mode: 'auto' as const }],
  ['the update is not downloaded yet', { phase: 'available' as const }],
  ['the user chose Later', { snoozedUntil: new Date(Date.now() + 60_000).toISOString() }],
])('does not install if %s', async (_, over) => {
  const { tick, install } = setup(over)
  await tick()
  expect(install).not.toHaveBeenCalled()
})

test('installs each version once, even after a restart', async () => {
  const { tick, start, install, news } = setup()
  await tick()
  await tick()
  await start()()
  expect(install).toHaveBeenCalledOnce()
  news.version = '1.2.0'
  await tick()
  expect(install).toHaveBeenCalledTimes(2)
})

test('tries again later if the user came back or another update step was running', async () => {
  const { tick, install, free } = setup()
  free.mockResolvedValueOnce(false)
  await tick()
  expect(install).not.toHaveBeenCalled()
  free.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
  await tick()
  install.mockResolvedValueOnce(false)
  await tick()
  await tick()
  await tick()
  expect(install).toHaveBeenCalledTimes(3)
})
