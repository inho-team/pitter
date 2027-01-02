import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, onTestFinished, vi } from 'vitest'
import { app } from 'electron'
import { type HostRuntime, type HostState, type Page } from '../src/browser-host/contracts.js'
import { createState } from '../src/browser-host/state.js'
import { createPrompts } from '../src/browser-host/prompts.js'
import { createPlacement } from '../src/browser-host/placement.js'
import { createPermissions } from '../src/browser-host/permissions.js'
import { createRoutes } from '../src/browser-host/routes.js'
import { createInput } from '../src/browser-host/input.js'
import { createLifecycle } from '../src/browser-host/lifecycle.js'
import { createNavigation } from '../src/browser-host/navigation.js'
import { createControl } from '../src/browser-host/control.js'
import { createInspect } from '../src/browser-host/inspect.js'
import { createWatch } from '../src/browser-host/watch.js'
import { createLogins } from '../src/browser-host/logins.js'
import { createPageViews } from '../src/browser-host/extensions.js'
import { createSessions } from '../src/browser-host/sessions.js'

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    app: Object.assign(new EventEmitter(), { userAgentFallback: 'Test', getPath: vi.fn() }),
    dialog: { showMessageBox: vi.fn(), showMessageBoxSync: vi.fn(), showOpenDialog: vi.fn() },
    clipboard: { writeText: vi.fn() },
    net: { request: vi.fn() },
    Menu: { buildFromTemplate: vi.fn() },
    webContents: { fromFrame: vi.fn() },
    session: { fromPartition: vi.fn() },
    WebContentsView: vi.fn(),
  }
})
afterEach(() => {
  app.removeAllListeners()
  vi.resetAllMocks()
  vi.useRealTimers()
})

export const site = 'https://example.test'
export function setup(owner: Page['owner'] = 'agent', extensionFiles?: string, cipher?: HostState['opts']['cipher']) {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
  const dir = mkdtempSync(join(tmpdir(), 'host-test-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  if (extensionFiles)
    writeFileSync(
      join(dir, 'browser-extensions.json'),
      JSON.stringify({ partitions: { work: 'persist:pitter-browser-work-123' } }),
    )
  const pane = () => ({ addChildView: vi.fn(), removeChildView: vi.fn() })
  const win = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    getContentBounds: () => ({ x: 100, y: 200 }),
    webContents: Object.assign(new EventEmitter(), {
      getZoomFactor: () => 1.5,
      focus: vi.fn(),
      isDestroyed: () => false,
    }),
    contentView: pane(),
    getContentSize: () => [800, 600],
  })
  const stage = {
    isDestroyed: () => false,
    isVisible: () => true,
    contentView: pane(),
    hide: vi.fn(),
    setContentSize: vi.fn(),
  }
  const events = {
    restHours: () => 0,
    identity: () => 'native',
    route: vi.fn(),
    allows: (url: string) => url.startsWith(site + '/'),
    profileName: (id: string) => id,
    openTab: vi.fn(() => 'opened'),
    closeTab: vi.fn(),
    openFrom: vi.fn(),
    docStarted: vi.fn(),
    state: vi.fn(),
    permission: vi.fn(),
    login: vi.fn(),
    popup: vi.fn(() => 'child'),
    blocked: vi.fn(),
    closed: vi.fn(),
    zoomBy: vi.fn(),
    console: vi.fn(),
    downloads: vi.fn(),
    displayOf: () => ({ zoom: 125, fit: false }),
  }
  const systemMedia = { has: () => true, ask: vi.fn(async () => true) }
  const opts = {
    command: vi.fn(),
    search: () => 'google' as const,
    preload: 'fixture',
    passkeyPreload: 'passkey',
    cipher,
    owner: { confirm: async () => false, check: async () => 'none' as const },
    passwordOffers: vi.fn(),
    passwordUnfilled: vi.fn(),
    extensions: { dir, home: dir, files: extensionFiles ?? dir, quiet: true, show: vi.fn() },
    downloadsDir: dir,
    window: () => win,
    ko: () => false,
    loginFile: join(dir, 'login'),
    passwordFile: join(dir, 'vault'),
    systemMedia,
    hover: vi.fn(),
    focused: vi.fn(),
  }
  const state: HostState = {
    opts: { ...opts, window: () => Object.assign(win, {} as Electron.BrowserWindow) },
    events: Object.assign(events, {} as NonNullable<HostState['events']>),
    stage: Object.assign(stage, {} as Electron.BrowserWindow),
    downloadSeq: 0,
  }
  const host = (): HostRuntime => runtime
  const runtime: HostRuntime = {
    ...createState(state),
    ...createPlacement(state, host),
    ...createPrompts(state, host),
    ...createPermissions(state, host),
    ...createInput(state, host),
    ...createRoutes(state, host),
    ...createLifecycle(state, host),
    ...createWatch(state, host),
    ...createLogins(state, host),
    ...createPageViews(state, host),
    ...createSessions(state, host),
  }
  const wc = Object.assign(new EventEmitter(), {
    ipc: new EventEmitter(),
    session: {},
    isDestroyed: () => false,
    isFocused: () => true,
    isLoading: () => false,
    getURL: () => site + '/',
    getTitle: () => 'Example',
    getZoomFactor: () => 2,
    setZoomFactor: vi.fn(),
    navigationHistory: {
      goBack: vi.fn(),
      goForward: vi.fn(),
      canGoBack: () => true,
      canGoForward: () => false,
      clear: vi.fn(),
    },
    isAudioMuted: () => false,
    setAudioMuted: vi.fn(),
    setBackgroundThrottling: vi.fn(),
    getBackgroundThrottling: () => false,
    loadURL: vi.fn(async (_url: string) => {}),
    setWindowOpenHandler: vi.fn(),
    focus: vi.fn(),
    isLoadingMainFrame: () => false,
    stop: vi.fn(),
    reloadIgnoringCache: vi.fn(),
    stopFindInPage: vi.fn(),
    close: vi.fn(),
    reload: vi.fn(),
    findInPage: vi.fn(() => 42),
    debugger: Object.assign(new EventEmitter(), {
      isAttached: () => false,
      attach: vi.fn(),
      sendCommand: vi.fn(async () => ({})),
    }),
    setWebRTCIPHandlingPolicy: vi.fn(),
    executeJavaScriptInIsolatedWorld: vi.fn(async (): Promise<unknown> => true),
    capturePage: vi.fn(async () => ({ isEmpty: () => false, toPNG: () => Buffer.from('picture') })),
  })
  const view = {
    webContents: wc,
    setBackgroundColor: vi.fn(),
    setBounds: vi.fn(),
    setBorderRadius: vi.fn(),
    getBounds: () => ({ x: 20, y: 10, width: 200, height: 100 }),
  }
  const p: Page = {
    id: 'tab',
    owner,
    spaceId: owner === 'agent' ? 'a' : 'me',
    jar: owner === 'agent' ? 'a' : 'me',
    placed: true,
    view: Object.assign(view, {} as Page['view']),
    input: { at: 0, popup: false },
    emulation: {},
    turns: [],
    doc: 1,
    hidden: 0,
  }
  runtime.pages.set(p.id, p)
  const api = {
    ...createNavigation(state, runtime),
    ...createControl(state, runtime),
    ...createInspect(state, runtime),
  }
  return { p, wc, view, win, stage, runtime, api, events, systemMedia, dir, show: opts.extensions.show }
}
