import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { defaultDesktopOptions } from '@pitter/protocol'
import type { MacInstaller } from '../src/mac-install.js'
import { createUpdates, startUpdates, type UpdateDeps, type UpdateNews } from '../src/updates.js'
import { signedRelease, signingPublicKey } from './signed-release.js'
import { releases } from '../src/release.js'

const fake = vi.hoisted(() => ({
  getPath: vi.fn(),
  getVersion: vi.fn(() => '1.0.0'),
  relaunch: vi.fn(),
  quit: vi.fn(),
  prependListener: vi.fn(),
  openPath: vi.fn(async () => ''),
  openExternal: vi.fn(async () => {}),
  showMessageBox: vi.fn(),
  fromPartition: vi.fn(),
  runningUnderARM64Translation: true,
}))
vi.mock('electron', () => ({
  app: fake,
  shell: fake,
  dialog: fake,
  session: fake,
  Notification: { isSupported: () => false },
}))

let dir: string
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  fake.showMessageBox.mockReset()
  rmSync(dir, { recursive: true, force: true })
})
function setup(platform = 'darwin', payload = 'abc', result = 'completed', installer?: MacInstaller) {
  dir = mkdtempSync(join(tmpdir(), 'pitter-update-flow-'))
  fake.getPath.mockReturnValue(dir)
  const name = platform === 'win32' ? 'pitter-win-x64.exe' : 'pitter-mac-arm64.dmg'
  const url = releases + '/download/v1.1.0/' + name
  const feed = vi.fn(async () => Response.json([signedRelease('v1.1.0')]))
  vi.stubGlobal('fetch', feed)
  const ses = new EventEmitter()
  let saved = ''
  const downloadURL = vi.fn(() => {
    const item = Object.assign(new EventEmitter(), {
      getURLChain: () => [url],
      getTotalBytes: () => 4,
      getReceivedBytes: () => 2,
      setSavePath: (path: string) => {
        saved = path
        writeFileSync(path, payload)
      },
    })
    ses.emit('will-download', {}, item)
    item.emit('updated')
    item.emit('done', {}, result)
  })
  fake.fromPartition.mockReturnValue(Object.assign(ses, { downloadURL }))
  const w = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    isVisible: () => true,
    isMinimized: () => false,
  }) as unknown as Electron.BrowserWindow
  const news: (UpdateNews | undefined)[] = []
  const tell = vi.fn()
  const options = { ...defaultDesktopOptions }
  const restart = (checked?: UpdateDeps['checked']) =>
    createUpdates({
      checked,
      signingPublicKey,
      platform,
      arch: 'x64',
      ko: false,
      options: () => options,
      window: () => w,
      current: () => w,
      tell,
      installer,
      changed: (n) => news.push(n),
    })
  return {
    feed,
    options,
    news,
    check: restart(),
    restart,
    downloadURL,
    tell,
    w,
    spoil: () => writeFileSync(saved, 'changed'),
  }
}
test('off skips network and a timer runs after 15 seconds and then once a day', async () => {
  const { options, feed, check } = setup()
  // startUpdates trusts only the real signing key, so a signed test release would count as a failed check.
  feed.mockImplementation(async () => Response.json([]))
  options.automaticUpdateMode = 'off'
  await check(false)
  expect(feed).not.toHaveBeenCalled()
  options.automaticUpdateMode = 'notify'
  vi.useFakeTimers()
  startUpdates(
    false,
    () => options,
    () => {},
    () => undefined,
  )
  await vi.advanceTimersByTimeAsync(14999)
  expect(feed).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(feed).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(23 * 3_600_000)
  expect(feed).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(3_600_000 + 300_000)
  expect(feed).toHaveBeenCalledTimes(2)
})
test('the environment switch stops timed checks and keeps the manual one', async () => {
  const { options, feed } = setup()
  vi.stubEnv('PITTER_NO_UPDATE_CHECK', '1')
  vi.useFakeTimers()
  try {
    const check = startUpdates(
      false,
      () => options,
      () => {},
      () => undefined,
    )!
    await vi.advanceTimersByTimeAsync(2 * 86_400_000)
    expect(feed).not.toHaveBeenCalled()
    await check()
    expect(feed).toHaveBeenCalledOnce()
  } finally {
    vi.unstubAllEnvs()
  }
})
test('auto only downloads, reports progress, reuses the receipt and rechecks after Install', async () => {
  const { options, news, check, downloadURL, spoil } = setup()
  options.automaticUpdateMode = 'auto'
  await check(false)
  await check(false)
  expect(downloadURL).toHaveBeenCalledOnce()
  expect(fake.showMessageBox).not.toHaveBeenCalled()
  expect(news).toContainEqual(expect.objectContaining({ phase: 'downloading', progress: 50 }))
  expect(news.at(-1)?.phase).toBe('verified')
  spoil()
  fake.showMessageBox.mockResolvedValueOnce({ response: 1 })
  await check.act('install', '1.1.0')
  expect(fake.openPath).not.toHaveBeenCalled()
  expect(fake.quit).not.toHaveBeenCalled()
  expect(news.at(-1)?.ready).toBe(false)
})
test.each([
  ['bad', 'completed'],
  ['abc', 'interrupted'],
])('discards failed downloads (%s, %s)', async (payload, result) => {
  const { check, options, tell, news } = setup('darwin', payload, result)
  options.automaticUpdateMode = 'auto'
  await check(false)
  expect(readdirSync(dir)).toEqual([])
  expect(news.at(-1)?.phase).toBe('available')
  expect(tell).not.toHaveBeenCalled()
  expect(fake.quit).not.toHaveBeenCalled()
  expect(fake.openPath).not.toHaveBeenCalled()
})
test('previews notes and Rosetta before download, opens only on Install and checks the next launch', async () => {
  const { check, tell, news } = setup()
  await check(true)
  expect(news.at(-1)?.rosetta).toBe(true)
  expect(news.at(-1)?.notes[0]?.body).toContain('Release details')
  await check.act('download', '1.1.0')
  expect(fake.showMessageBox).not.toHaveBeenCalled()
  expect(fake.openPath).not.toHaveBeenCalled()
  await check.act('install', '1.1.0')
  expect(fake.openPath).toHaveBeenCalledOnce()
  fake.getVersion.mockReturnValueOnce('1.1.0')
  check.confirm()
  check.confirm()
  expect(tell).toHaveBeenCalledOnce()
  expect(tell.mock.calls[0]![0]).toBe('Update installed')
})
test('Windows only schedules NSIS after explicit consent and does not download twice', async () => {
  const { check, downloadURL } = setup('win32')
  await check(true)
  expect(await check.act('install', '1.1.0')).toBe(false)
  await check.act('download', '1.1.0')
  expect(await check.act('install', '1.2.0')).toBe(false)
  expect(fake.relaunch).not.toHaveBeenCalled()
  expect(fake.quit).not.toHaveBeenCalled()
  await check(true)
  await check.act('install', '1.1.0')
  expect(downloadURL).toHaveBeenCalledOnce()
  expect(fake.relaunch).toHaveBeenCalledWith({
    execPath: expect.stringContaining('pitter-win-x64.exe'),
    args: ['/S', '--updated', '--force-run'],
  })
  expect(fake.quit).toHaveBeenCalledOnce()
})

test('background pagination uses one request per tick and includes all skipped notes', async () => {
  const { feed, check, news } = setup()
  const response = await feed()
  feed.mockClear()
  feed
    .mockResolvedValueOnce(
      Response.json(await response.json(), { headers: { link: '<https://example.org>; rel="next"' } }),
    )
    .mockResolvedValueOnce(Response.json([{ tag_name: 'v1.0.1', draft: false, prerelease: false, body: 'Older' }]))
  await check(false)
  expect(feed).toHaveBeenCalledOnce()
  expect(news.at(-1)).toBeUndefined()
  await check(false)
  expect(feed).toHaveBeenCalledTimes(2)
  expect(news.at(-1)?.notes.map((n) => n.body)).toEqual(['Release details', 'Older'])
})
test('a track change invalidates an outstanding automatic download offer', async () => {
  const { check, options, tell, news } = setup()
  options.automaticUpdateMode = 'auto'
  await check(false)
  options.updateTrack = 'nightly'
  check.reset()
  expect(news.at(-1)).toBeUndefined()
  expect(tell).not.toHaveBeenCalled()
  expect(await check.act('install', '1.1.0')).toBe(false)
  await check(false)
  expect(news.at(-1)).toBeUndefined()
  expect(fake.openPath).not.toHaveBeenCalled()
})

test('rollback is offline, needs confirmation and rejects a changed installer', async () => {
  const { check, feed, spoil } = setup()
  await check(true)
  await check.act('download', '1.1.0')
  fake.getVersion.mockReturnValue('1.2.0')
  try {
    fake.showMessageBox.mockResolvedValueOnce({ response: 2 })
    await check.rollback()
    expect(fake.openPath).not.toHaveBeenCalled()
    fake.showMessageBox.mockResolvedValueOnce({ response: 0 })
    await check.rollback()
    expect(fake.openPath).toHaveBeenCalledOnce()
    spoil()
    fake.showMessageBox.mockResolvedValueOnce({ response: 0 }).mockResolvedValueOnce({ response: 1 })
    await check.rollback()
    expect(fake.openPath).toHaveBeenCalledOnce()
    expect(feed).toHaveBeenCalledOnce()
    expect(fake.relaunch).not.toHaveBeenCalled()
    expect(fake.quit).not.toHaveBeenCalled()
  } finally {
    fake.getVersion.mockReturnValue('1.0.0')
  }
})

test('a pending receipt cannot overwrite a symlink target', async () => {
  const { check } = setup()
  const { symlinkSync, readFileSync, mkdirSync } = await import('node:fs')
  const folder = join(dir, 'other')
  mkdirSync(folder)
  const target = join(folder, 'data')
  writeFileSync(target, 'private data')
  const receipt = join(dir, 'pending-update.txt')
  try {
    symlinkSync(target, receipt)
  } catch (error) {
    if (process.platform !== 'win32' || (error as NodeJS.ErrnoException).code !== 'EPERM') throw error
    // A junction is a real redirect even without Developer Mode or elevation.
    symlinkSync(folder, receipt, 'junction')
  }
  fake.showMessageBox.mockResolvedValueOnce({ response: 1 })
  await check(true)
  await check.act('download', '1.1.0')
  await check.act('install', '1.1.0')
  expect(readFileSync(target, 'utf8')).toBe('private data')
  expect(fake.openPath).not.toHaveBeenCalled()
})
test('cannot install if the history cannot be committed', async () => {
  const { check, news } = setup()
  const { mkdirSync } = await import('node:fs')
  mkdirSync(join(dir, 'verified-release.txt'))
  fake.showMessageBox.mockResolvedValueOnce({ response: 1 })
  await check(true)
  await check.act('download', '1.1.0')
  expect(news.at(-1)?.phase).toBe('available')
  expect(readdirSync(dir)).toEqual(['verified-release.txt'])
  expect(fake.openPath).not.toHaveBeenCalled()
})

test('a visible window gets the banner without an OS notification or dialog', async () => {
  const { check, tell, news } = setup()
  await check(false)
  expect(news.at(-1)?.phase).toBe('available')
  expect(tell.mock.calls.length).toBe(0)
  await check(true)
  expect(fake.showMessageBox).not.toHaveBeenCalled()
})

test('Later persists across launches and expires at 24 hours even for a cached download', async () => {
  const { check, restart, options, news, downloadURL } = setup()
  options.automaticUpdateMode = 'auto'
  vi.useFakeTimers({ toFake: ['Date'] })
  await check(false)
  await check.act('later', '1.1.0')
  const until = Date.now() + 86400000
  expect(news.at(-1)?.snoozedUntil).toBe(new Date(until).toISOString())
  const relaunched = restart()
  vi.setSystemTime(until - 1)
  await relaunched(false)
  expect(news.at(-1)?.snoozedUntil).toBeTruthy()
  vi.setSystemTime(until)
  await relaunched(false)
  expect(news.at(-1)?.snoozedUntil).toBeUndefined()
  expect(news.at(-1)?.phase).toBe('verified')
  expect(downloadURL).toHaveBeenCalledOnce()
})
test('reset, rollback, a new version and a manual check clear Later', async () => {
  const { check, news, feed } = setup()
  await check(false)
  for (const reset of [check.reset, check.rollback, () => check(true)]) {
    await check.act('later', '1.1.0')
    expect(news.at(-1)?.snoozedUntil).toBeTruthy()
    fake.showMessageBox.mockResolvedValue({ response: 1 })
    await reset()
    await check(false)
    expect(news.at(-1)?.snoozedUntil).toBeUndefined()
  }
  await check.act('later', '1.1.0')
  feed.mockResolvedValueOnce(Response.json([signedRelease('v1.2.0')]))
  await check(false)
  expect(news.at(-1)?.version).toBe('1.2.0')
  expect(news.at(-1)?.snoozedUntil).toBeUndefined()
  await check(false)
  expect(news.at(-1)?.snoozedUntil).toBeUndefined()
})
test('a mandatory update ignores Later', async () => {
  setup()
  const { updateSnooze } = await import('../src/update-snooze.js')
  const snooze = updateSnooze(join(dir, 'update-snooze.json'))
  snooze.later('1.1.0')
  expect(snooze.status('1.1.0', true)).toEqual({})
})
test('Windows rechecks the file after download before scheduling NSIS', async () => {
  const { check, spoil } = setup('win32')
  await check(true)
  await check.act('download', '1.1.0')
  spoil()
  fake.showMessageBox.mockResolvedValue({ response: 1 })
  await check.act('install', '1.1.0')
  expect(fake.relaunch).not.toHaveBeenCalled()
  expect(fake.quit).not.toHaveBeenCalled()
  expect(readdirSync(dir)).not.toContain('pending-update.txt')
})

test('a missing signature invalidates the previous offer before another download', async () => {
  const { feed, check, downloadURL } = setup()
  await check(false)
  feed.mockResolvedValueOnce(Response.json([{ ...signedRelease('v1.1.0'), body: 'Unsigned' }]))
  await check(false)
  expect(await check.act('download', '1.1.0')).toBe(false)
  expect(downloadURL).not.toHaveBeenCalled()
})

function fakeInstaller(prepare: MacInstaller['prepare']) {
  return {
    prepare: vi.fn(prepare),
    swap: vi.fn(),
    finish: vi.fn(async () => {}),
    forget: vi.fn(),
    onStay: vi.fn(),
    stay: vi.fn(),
  }
}
test('macOS quits to replace itself, and offers the update again if the user stays', async () => {
  const installer = fakeInstaller(async () => true)
  const { check, news } = setup('darwin', 'abc', 'completed', installer)
  await check(true)
  await check.act('download', '1.1.0')
  await check.act('install', '1.1.0')
  expect(installer.prepare).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('pitter-mac-arm64.dmg'), '1.1.0')
  expect(fake.quit).toHaveBeenCalledOnce()
  expect(fake.openPath).not.toHaveBeenCalled()
  expect(news.at(-1)?.phase).toBe('installing')
  installer.onStay.mock.calls[0]![0]()
  expect(news.at(-1)?.phase).toBe('verified')
  await expect.poll(() => readdirSync(dir)).not.toContain('pending-update.txt')
  check.confirm()
  expect(installer.finish).toHaveBeenCalledOnce()
})
test('macOS opens the image if it cannot replace itself', async () => {
  const { check } = setup(
    'darwin',
    'abc',
    'completed',
    fakeInstaller(async () => false),
  )
  await check(true)
  await check.act('download', '1.1.0')
  fake.showMessageBox.mockResolvedValueOnce({ response: 0 })
  await check.act('install', '1.1.0')
  expect(fake.openPath).toHaveBeenCalledOnce()
  expect(fake.quit).not.toHaveBeenCalled()
  expect(fake.showMessageBox.mock.calls[0]![1].message).toBe('The installer is open.')
})
test('macOS neither quits nor opens an image whose app is not genuine', async () => {
  const { check, news } = setup(
    'darwin',
    'abc',
    'completed',
    fakeInstaller(async () => Promise.reject(Error('Bad signature'))),
  )
  await check(true)
  await check.act('download', '1.1.0')
  fake.showMessageBox.mockResolvedValueOnce({ response: 1 })
  await check.act('install', '1.1.0')
  expect(fake.quit).not.toHaveBeenCalled()
  expect(fake.openPath).not.toHaveBeenCalled()
  expect(news.at(-1)?.phase).toBe('available')
  expect(readdirSync(dir)).not.toContain('pending-update.txt')
})
test('macOS does not install at a later quit if the update could not be recorded', async () => {
  const installer = fakeInstaller(async () => true)
  const { check } = setup('darwin', 'abc', 'completed', installer)
  const { mkdirSync } = await import('node:fs')
  mkdirSync(join(dir, 'pending-update.txt'))
  await check(true)
  await check.act('download', '1.1.0')
  fake.showMessageBox.mockResolvedValueOnce({ response: 1 })
  await check.act('install', '1.1.0')
  expect(fake.quit).not.toHaveBeenCalled()
  expect(installer.forget).toHaveBeenCalledOnce()
})
test('macOS drops the prepared copy if the track changes meanwhile', async () => {
  const installer = fakeInstaller(async () => {
    options.updateTrack = 'nightly'
    return true
  })
  const { check, options } = setup('darwin', 'abc', 'completed', installer)
  await check(true)
  await check.act('download', '1.1.0')
  await check.act('install', '1.1.0')
  expect(fake.quit).not.toHaveBeenCalled()
  expect(installer.forget).toHaveBeenCalledOnce()
})

async function unattended(platform: string, prepare: MacInstaller['prepare'], still: boolean) {
  const installer = fakeInstaller(prepare)
  const all = setup(platform, 'abc', 'completed', installer)
  all.options.automaticUpdateMode = 'install'
  await all.check(false)
  expect(all.news.at(-1)?.phase).toBe('verified')
  await all.check.act('install', '1.1.0', async () => still)
  return { ...all, installer }
}
test.each(['darwin', 'win32'])('installs unattended on %s', async (platform) => {
  await unattended(platform, async () => true, true)
  expect(fake.quit).toHaveBeenCalledOnce()
  expect(fake.showMessageBox).not.toHaveBeenCalled()
})
test.each<[string, string, MacInstaller['prepare'], boolean]>([
  ['the user came back', 'darwin', async () => true, false],
  ['the user came back on Windows', 'win32', async () => true, false],
  ['the app cannot replace itself', 'darwin', async () => false, true],
  ['the new app is not genuine', 'darwin', async () => Promise.reject(Error('Bad signature')), true],
])('an unattended installation shows nothing and does not quit if %s', async (_, platform, prepare, still) => {
  const { news, installer } = await unattended(platform, prepare, still)
  expect(fake.quit).not.toHaveBeenCalled()
  expect(fake.relaunch).not.toHaveBeenCalled()
  expect(fake.openPath).not.toHaveBeenCalled()
  expect(fake.showMessageBox).not.toHaveBeenCalled()
  expect(installer.forget).toHaveBeenCalled()
  expect(['available', 'verified']).toContain(news.at(-1)?.phase)
  expect(readdirSync(dir)).not.toContain('pending-update.txt')
})

test('a releases page that will not open is reported, and rollback falls back to the warning', async () => {
  const { check } = setup()
  await check(true)
  expect(await check.act('openRelease', '1.1.0')).toBe(true)
  expect(fake.openExternal).toHaveBeenCalledWith(releases)
  fake.openExternal.mockRejectedValueOnce(new Error('no browser'))
  expect(await check.act('openRelease', '1.1.0')).toBe(false)
  fake.getVersion.mockReturnValue('1.2.0')
  try {
    fake.showMessageBox.mockResolvedValue({ response: 0 })
    fake.openExternal.mockRejectedValueOnce(new Error('no browser'))
    await check.rollback()
    // The first dialog offered the releases page. It did not open, so the warning came next.
    expect(fake.showMessageBox).toHaveBeenCalledTimes(2)
  } finally {
    fake.getVersion.mockReturnValue('1.0.0')
  }
})

test('a download that keeps failing counts as one failed check each time', async () => {
  const checked = vi.fn()
  const { options, restart } = setup('darwin', 'bad')
  options.automaticUpdateMode = 'auto'
  const check = restart(checked)
  await check(false)
  await check(false)
  expect(checked.mock.calls).toEqual([[{ ok: false }], [{ ok: false }]])
})
