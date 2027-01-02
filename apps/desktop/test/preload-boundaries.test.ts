import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import type { ConnectBridge, LocalBridge, RemoteBridge } from '@pitter/protocol'
import type { ExtensionPageBridge } from '../src/extensions/page-bridge.js'
import { afterEach, expect, test, vi } from 'vitest'
import { contextBridge, ipcRenderer } from 'electron'
import {
  TOKEN_GET,
  REMOTE_GET,
  REMOTE_CONNECT,
  NOTIFY_CHANNEL,
  COMMAND_CHANNEL,
  BROWSER_HOVER,
  BROWSER_FOCUS,
  EXTENSION_SHOW,
  PASSWORD_OFFERS,
} from '../src/commands.js'

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    contextBridge: { exposeInMainWorld: vi.fn() },
    ipcRenderer: Object.assign(new EventEmitter(), {
      invoke: vi.fn(),
      sendSync: vi.fn(() => 'fixture'),
      send: vi.fn(),
    }),
  }
})
afterEach(() => {
  ipcRenderer.removeAllListeners()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})
async function load(protocol: string, ...flags: string[]) {
  vi.resetModules()
  vi.stubGlobal('location', { protocol })
  vi.stubGlobal('window', new EventTarget())
  const argv = process.argv
  try {
    process.argv = flags
    await import('../src/preload.js')
  } finally {
    process.argv = argv
  }
  return Object.fromEntries(vi.mocked(contextBridge.exposeInMainWorld).mock.calls)
}

const shared = {
  sessionToken: true,
  appVersion: true,
  platform: true,
  onCommand: true,
  updates: true,
  globalVoice: true,
} as const
const remoteKeys = { ...shared, remote: true, notify: true } satisfies Record<keyof RemoteBridge, true>
const localKeys = {
  ...shared,
  assistantUnlock: true,
  unity: true,
  unitySnapshot: true,
  onUnityChange: true,
  openLocalProject: true,
  openPreview: true,
  filePath: true,
  browser: true,
  mail: true,
  passwords: true,
  extensions: true,
  network: true,
  desktopOptions: true,
  caffeinate: true,
} satisfies Record<keyof LocalBridge, true>

test('both names expose only the capabilities of this window', async () => {
  const { pitter, krill } = await load('http:', '--pitter-projects=1')
  expect(krill).toBe(pitter)
  expect(Object.keys(pitter).sort()).toEqual(Object.keys(localKeys).sort())
  expect((await load('http:')).pitter).not.toHaveProperty('openLocalProject')
})

test('the local connection file can only read and change the remote address', async () => {
  const exposed = await load('file:', '--pitter-remote=1', '--pitter-voice=1')
  expect(Object.keys(exposed)).toEqual(['pitterConnect'])
  const connect: ConnectBridge = exposed.pitterConnect
  const keys = { current: true, save: true } satisfies Record<keyof ConnectBridge, true>
  expect(Object.keys(connect).sort()).toEqual(Object.keys(keys).sort())
  await connect.current()
  await connect.save('https://example.test')
  expect(vi.mocked(ipcRenderer.invoke).mock.calls).toEqual([[REMOTE_GET], [REMOTE_CONNECT, 'https://example.test']])
  expect(ipcRenderer.sendSync).not.toHaveBeenCalled()
})

test('an extension page only gets the extension channel and never receives the IPC event', async () => {
  const source = readFileSync(new URL('../src/extensions/preload.cjs', import.meta.url), 'utf8')
  const exposeInMainWorld = vi.fn()
  const executeInMainWorld = vi.fn()
  runInNewContext(source, {
    require(name: string) {
      expect(name).toBe('electron')
      return { contextBridge: { exposeInMainWorld, executeInMainWorld }, ipcRenderer }
    },
  })
  expect(exposeInMainWorld.mock.calls.map(([name]) => name)).toEqual(['pitterExtension'])
  const bridge: ExtensionPageBridge = exposeInMainWorld.mock.calls[0]![1]
  const keys = { call: true, listen: true } satisfies Record<keyof ExtensionPageBridge, true>
  expect(Object.keys(bridge).sort()).toEqual(Object.keys(keys).sort())
  vi.mocked(ipcRenderer.invoke).mockResolvedValueOnce(['result'])
  await expect(bridge.call('tabs.query', [{}])).resolves.toEqual(['result'])
  expect(ipcRenderer.invoke).toHaveBeenCalledWith('pitter:extension', 'tabs.query', [{}])
  const listener = vi.fn()
  bridge.listen(listener)
  ipcRenderer.emit('pitter:extension', { sender: 'private' }, 'menu', 42)
  expect(listener.mock.calls).toEqual([['menu', 42]])
})
test('remote windows cannot retrieve the session token or control local browser and power settings', async () => {
  const { pitter, krill } = await load('https:', '--pitter-remote=1', '--pitter-version=2.0')
  expect(pitter).toBe(krill)
  expect(Object.keys(pitter).sort()).toEqual(Object.keys(remoteKeys).sort())
  expect(pitter).toMatchObject({ sessionToken: '', appVersion: '2.0', remote: true, globalVoice: undefined })
  for (const key of ['browser', 'passwords', 'extensions', 'filePath', 'caffeinate', 'network'])
    expect(pitter).not.toHaveProperty(key)
  expect(ipcRenderer.sendSync).not.toHaveBeenCalled()
  window.dispatchEvent(new Event('click'))
  await expect(pitter.updates.check()).resolves.toBe(false)
  await expect(pitter.updates.act('install', '2.0')).resolves.toBe(false)
  expect(ipcRenderer.invoke).not.toHaveBeenCalled()
  pitter.notify('Update', 'Ready', 'news')
  expect(ipcRenderer.send).toHaveBeenCalledWith(NOTIFY_CHANNEL, {
    title: 'Update',
    body: 'Ready',
    tag: 'news',
    sessionAlert: false,
  })
  const callback = vi.fn()
  const off = pitter.onCommand(callback)
  ipcRenderer.emit(COMMAND_CHANNEL, {}, 'focus')
  off()
  ipcRenderer.emit(COMMAND_CHANNEL, {}, 'ignored')
  expect(callback).toHaveBeenCalledExactlyOnceWith('focus')
})
test('local page subscriptions strip the privileged event and detach even for grouped extension channels', async () => {
  const { pitter } = await load('http:', '--pitter-voice=1')
  expect(ipcRenderer.sendSync).toHaveBeenCalledExactlyOnceWith(TOKEN_GET)
  expect(pitter.sessionToken).toBe('fixture')
  const callback = vi.fn()
  const off = [
    pitter.browser.onHover(callback),
    pitter.browser.onFocus(callback),
    pitter.passwords.onOffers(callback),
    pitter.extensions.onNews(callback),
    pitter.globalVoice.onCommand(callback),
  ]
  const sender = { senderId: 1 }
  ipcRenderer.emit(BROWSER_HOVER, sender, 'page', 'https://example.test')
  ipcRenderer.emit(BROWSER_FOCUS, sender, 'page', 'space')
  ipcRenderer.emit(PASSWORD_OFFERS, sender, [])
  ipcRenderer.emit('browserExtensions:changed', sender)
  ipcRenderer.emit('browserExtensions:toolbarChanged', sender, { profileId: 'work' })
  ipcRenderer.emit('browserExtensions:popupRequested', sender, { browserPageId: 'page', extensionId: 'id' })
  ipcRenderer.emit('browserExtensions:sidePanelsChanged', sender, [])
  ipcRenderer.emit('browserExtensions:installPromptRequested', sender, { requestId: 'request' })
  ipcRenderer.emit('browserExtensions:installPromptClosed', sender, { requestId: 'request' })
  ipcRenderer.emit(EXTENSION_SHOW, sender, 'page')
  ipcRenderer.emit('voice-command', sender, 'stop')
  expect(callback.mock.calls).toEqual([
    ['page', 'https://example.test'],
    ['page', 'space'],
    [[]],
    [{ kind: 'list' }],
    [{ kind: 'bar', profileId: 'work' }],
    [{ kind: 'popup', pageId: 'page', extensionId: 'id' }],
    [{ kind: 'panels', panels: [] }],
    [{ kind: 'prompt', prompt: { requestId: 'request' } }],
    [{ kind: 'promptClosed', requestId: 'request' }],
    [{ kind: 'show', pageId: 'page' }],
    ['stop'],
  ])
  for (const dispose of off) dispose()
  expect(ipcRenderer.eventNames()).toEqual([])
})

// Electron sends these functions to the page as text, so a helper that the build adds outside them is missing there.
test.each(['browser-preload.cjs', 'passkey-preload.cjs', 'extension-preload.js'])(
  'the functions that the built %s passes to the page run on their own',
  (file) => {
    const executeInMainWorld = vi.fn()
    runInNewContext(readFileSync(new URL('../out/' + file, import.meta.url), 'utf8'), {
      require: () => ({ contextBridge: { exposeInMainWorld: vi.fn(), executeInMainWorld }, ipcRenderer }),
      process: { platform: 'linux', isMainFrame: true },
      window: new EventTarget(),
      document: new EventTarget(),
      addEventListener() {},
    })
    expect(executeInMainWorld).toHaveBeenCalled()
    for (const [{ func, args = [] }] of executeInMainWorld.mock.calls) {
      const page = {
        args,
        window: {},
        chrome: { runtime: { id: 'demo' }, tabs: {} },
        pitterExtension: { call: vi.fn(), listen: vi.fn() },
      }
      expect(() => runInNewContext(`(${String(func)})(...args)`, page)).not.toThrow()
    }
  },
)
