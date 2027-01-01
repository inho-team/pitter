import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { defaultDesktopOptions } from '@pitter/protocol'
import { releases } from '../src/release.js'
import type { SplashStep } from '../src/splash.js'
import { startUpdates } from '../src/updates.js'
import { signedRelease } from './signed-release.js'

const fake = vi.hoisted(() => ({
  getPath: vi.fn(),
  getVersion: () => '1.0.0',
  relaunch: vi.fn(),
  quit: vi.fn(),
  fromPartition: vi.fn(),
  told: vi.fn(),
}))
vi.mock('electron', () => ({
  app: fake,
  session: fake,
  shell: {},
  dialog: {},
  BrowserWindow: class {},
  Notification: Object.assign(fake.told, { isSupported: () => true }),
}))
vi.mock('../src/update-key.js', async () => ({
  updateKey: (await import('./signed-release.js')).signingPublicKey,
}))

const real = { platform: process.platform, arch: process.arch }
const pretend = (o: typeof real) => {
  for (const [key, value] of Object.entries(o)) Object.defineProperty(process, key, { value })
}
let dir: string
beforeEach(() => {
  pretend({ platform: 'win32', arch: 'x64' })
  dir = mkdtempSync(join(tmpdir(), 'pitter-startup-install-'))
  fake.getPath.mockReturnValue(dir)
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json([signedRelease('v1.1.0')])),
  )
  const ses = new EventEmitter()
  const downloadURL = () => {
    const item = Object.assign(new EventEmitter(), {
      getURLChain: () => [`${releases}/download/v1.1.0/pitter-win-x64.exe`],
      getTotalBytes: () => 4,
      getReceivedBytes: () => 2,
      setSavePath: (path: string) => writeFileSync(path, 'abc'),
    })
    ses.emit('will-download', {}, item)
    item.emit('updated')
    item.emit('done', {}, 'completed')
  }
  fake.fromPartition.mockReturnValue(Object.assign(ses, { downloadURL }))
})
afterEach(() => {
  pretend(real)
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

/** One start of the app. Returns what the start window showed. */
async function start(skipAt?: SplashStep['step']) {
  const steps: SplashStep[] = []
  let skip = () => {}
  const options = { ...defaultDesktopOptions, automaticUpdateMode: 'install' as const }
  const update = startUpdates(
    false,
    () => options,
    () => {},
    () => undefined,
  )
  const show = (s: SplashStep) => {
    steps.push(s)
    if (s.step === skipAt) skip()
  }
  await update!.atStart({ show, onSkip: (run) => void (skip = run) }, async () => false)
  return { steps, update: update! }
}

test('a new version is downloaded and installed at startup, once', async () => {
  const { steps } = await start()
  expect(steps.map((s) => s.step)).toEqual(['checking', 'downloading', 'downloading', 'installing'])
  expect(steps[2]).toEqual({ step: 'downloading', version: '1.1.0', progress: 50 })
  expect(fake.relaunch).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ args: ['/S', '--updated', '--force-run'] }),
  )
  expect(fake.quit).toHaveBeenCalledOnce()
  // The start window already told the user, so no notification appears.
  expect(fake.told).not.toHaveBeenCalled()

  // The old version starts again, so the installation did not work. It must not restart forever.
  const again = await start()
  expect(again.steps.map((s) => s.step)).toEqual(['checking', 'starting'])
  expect(fake.quit).toHaveBeenCalledOnce()
})

test('skipping during the download opens Pitter and leaves the update for later', async () => {
  const { steps, update } = await start('downloading')
  expect(steps.at(-1)).toEqual({ step: 'starting' })
  await vi.waitFor(() => expect(update.news()?.phase).toBe('verified'))
  expect([fake.quit.mock.calls.length, fake.relaunch.mock.calls.length]).toEqual([0, 0])
})
