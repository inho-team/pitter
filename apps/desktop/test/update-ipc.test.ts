import { defaultDesktopOptions } from '@pitter/protocol'
import { afterEach, expect, test, vi } from 'vitest'
import { listenRemoteUpdates } from '../src/desktop-ipc.js'
import { UPDATE_GET, UPDATE_ACT, UPDATE_NOW } from '../src/commands.js'
import { startUpdates } from '../src/updates.js'

const fake = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  openExternal: vi.fn(),
  relaunch: vi.fn(),
  quit: vi.fn(),
  fromPartition: vi.fn(),
}))
vi.mock('electron', () => ({
  ipcMain: { handle: (name: string, handler: (...args: unknown[]) => unknown) => fake.handlers.set(name, handler) },
  app: fake,
  shell: fake,
  session: fake,
}))
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  fake.handlers.clear()
  vi.clearAllMocks()
})
function setup(update: ReturnType<typeof startUpdates>) {
  const origin = 'https://example.org'
  const frame = { url: origin + '/app' }
  const sender = { mainFrame: frame, isFocused: () => true }
  const event = { sender, senderFrame: frame }
  listenRemoteUpdates(
    update,
    () => sender as unknown as Electron.WebContents,
    () => origin,
  )
  return {
    event,
    read: fake.handlers.get(UPDATE_GET)!,
    act: fake.handlers.get(UPDATE_ACT)!,
    check: fake.handlers.get(UPDATE_NOW)!,
  }
}
test('remote IPC rejects unrelated windows, subframes, foreign origins, unfocused actions and arbitrary parameters', async () => {
  const updater = Object.assign(vi.fn(), {
    news: () => ({ version: '1.2.0', phase: 'verified' as const, ready: true, notes: [] }),
    act: vi.fn(async () => true),
    reset: vi.fn(),
    refresh: vi.fn(),
    rollback: vi.fn(),
    stay: vi.fn(),
    atStart: vi.fn(),
    confirm: vi.fn(),
  })
  const { event, read, act, check } = setup(updater)
  expect([...fake.handlers.keys()].sort()).toEqual([UPDATE_GET, UPDATE_ACT, UPDATE_NOW].sort())
  expect(read(event)).toEqual({ update: updater.news() })
  const foreign = { url: 'https://example.org.invalid/' }
  for (const other of [
    { ...event, sender: { ...event.sender } },
    { ...event, senderFrame: { ...event.senderFrame } },
  ]) {
    expect(read(other)).toBeNull()
    expect(check(other)).toBe(false)
    expect(await act(other, 'install', '1.2.0')).toBe(false)
  }
  event.senderFrame.url = foreign.url
  expect(read(event)).toBeNull()
  expect(await act(event, 'install', '1.2.0')).toBe(false)
  event.senderFrame.url = 'https://example.org/'
  expect(await act(event, 'install', { path: 'bad' })).toBe(false)
  expect(await act(event, 'rollback', '1.2.0')).toBe(false)
  event.sender.isFocused = () => false
  expect(await act(event, 'install', '1.2.0')).toBe(false)
  expect(updater.act).not.toHaveBeenCalled()
  event.sender.isFocused = () => true
  expect(await act(event, 'install', '1.2.0')).toBe(true)
  expect(updater.act).toHaveBeenCalledWith('install', '1.2.0')
})
test('Store has no release client, timers or installer and opens only a fixed Store URI', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('process', Object.create(process, { windowsStore: { value: true } }))
  const feed = vi.fn()
  vi.stubGlobal('fetch', feed)
  const update = startUpdates(
    false,
    () => defaultDesktopOptions,
    vi.fn(),
    () => undefined,
  )
  expect(update).toBeUndefined()
  const { event, act, read, check } = setup(update)
  expect(read(event)).toMatchObject({ update: { store: true } })
  expect(check(event)).toBe(false)
  for (const action of ['download', 'install', 'later', 'openRelease', 'rollback'])
    expect(await act(event, action, '')).toBe(false)
  expect(await act(event, 'openStore', '')).toBe(true)
  expect(fake.openExternal).toHaveBeenCalledExactlyOnceWith('ms-windows-store://downloadsandupdates')
  expect(vi.getTimerCount()).toBe(0)
  for (const call of [feed, fake.fromPartition, fake.relaunch, fake.quit]) expect(call).not.toHaveBeenCalled()
})

test('a Store page that will not open is reported', async () => {
  vi.stubGlobal('process', Object.create(process, { windowsStore: { value: true } }))
  const update = startUpdates(
    false,
    () => defaultDesktopOptions,
    vi.fn(),
    () => undefined,
  )
  const { event, act } = setup(update)
  fake.openExternal.mockRejectedValueOnce(new Error('no Store'))
  expect(await act(event, 'openStore', '')).toBe(false)
  expect(fake.openExternal).toHaveBeenCalledExactlyOnceWith('ms-windows-store://downloadsandupdates')
})
