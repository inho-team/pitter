import { afterEach, expect, test, vi } from 'vitest'
import { installRemoteStop } from '../src/remote-stop.js'

const desktop = vi.hoisted(() => ({
  register: vi.fn<(_key: string, _press: () => Promise<void>) => boolean>(() => true),
  unregister: vi.fn(),
  isRegistered: vi.fn(() => true),
  once: vi.fn<(_name: string, _quit: () => void) => void>(),
  warn: vi.fn(),
  close: vi.fn(),
  reply: (_e: { data: boolean }) => {},
}))
vi.mock('electron', () => ({
  app: { once: desktop.once },
  dialog: { showMessageBox: desktop.warn },
  globalShortcut: desktop,
  MessageChannelMain: class {
    port1 = {
      start() {},
      once(_: string, fn: typeof desktop.reply) {
        desktop.reply = fn
      },
      close: desktop.close,
    }
    port2 = {}
  },
}))

afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

const origin = 'https://mac.example.test'
function setup(url = origin) {
  const postMessage = vi.fn()
  const win = {
    isDestroyed: () => false,
    webContents: { getURL: () => url, postMessage },
  } as unknown as Electron.BrowserWindow
  installRemoteStop(
    () => win,
    () => origin,
    false,
  )
  const [key, press] = desktop.register.mock.calls[0]!
  expect(key).toBe('Control+Alt+Shift+F10')
  return { press, postMessage }
}

test('a held shortcut sends one pause, never resumes, and unregisters at quit', async () => {
  const { press, postMessage } = setup()
  const first = press()
  await press()
  expect(postMessage).toHaveBeenCalledExactlyOnceWith('pitter:remote:pause', origin, [{}])
  desktop.reply({ data: true })
  await first
  expect(desktop.warn).not.toHaveBeenCalled()
  expect(desktop.close).toHaveBeenCalledOnce()
  desktop.once.mock.calls[0]![1]()
  expect(desktop.unregister).toHaveBeenCalledWith('Control+Alt+Shift+Escape')
  expect(desktop.unregister).toHaveBeenCalledWith('Control+Alt+Shift+F10')
})

test('an unrelated page receives no pause message', async () => {
  const { press, postMessage } = setup(origin + '.invalid')
  await press()
  expect(postMessage).not.toHaveBeenCalled()
  expect(desktop.warn).toHaveBeenCalledOnce()
})

test('missing or negative confirmation warns and allows another attempt', async () => {
  vi.useFakeTimers()
  const { press, postMessage } = setup()
  const first = press()
  await vi.advanceTimersByTimeAsync(5000)
  await first
  const second = press()
  desktop.reply({ data: false })
  await second
  expect(postMessage).toHaveBeenCalledTimes(2)
  expect(desktop.warn).toHaveBeenCalledTimes(2)
  expect(desktop.close).toHaveBeenCalledTimes(2)
})

test('a shortcut conflict tells the user how to stop on the Mac', () => {
  desktop.register.mockReturnValueOnce(false)
  setup()
  expect(desktop.warn).toHaveBeenCalledWith(
    expect.objectContaining({ message: expect.stringContaining('Control+Option+Command+Esc') }),
  )
  expect(desktop.once).not.toHaveBeenCalled()
})
