import { installMainPermissions } from './main-permissions.js'
import { projectDialogs } from './local-project.js'
import { desktopUnity, listenUnity } from './unity-ipc.js'
import { listenAssistantLock } from './assistant-lock.js'
import { isStoreBuild } from './store-build.js'
import { computerStop } from './computer-stop.js'
import { startupError } from './startup-error.js'
import { startupTimes } from './startup-times.js'
import { openSplash, type Splash } from './splash.js'
import { desktopOptions } from './desktop-options.js'
import { bindTabSwitch } from './tab-switch.js'
import { desktopNetwork } from './network.js'
// Pitter desktop app. Runs the Pitter server inside main and shows the screen in one window.
import { desktopGoogle } from './desktop-calendar.js'
import { DOC_SCHEME } from '@pitter/protocol'
import { openExternalLink } from './open-external.js'
import { defaultKnowledgeDir, startPitterServer, terminalsHeld, type PitterServer } from '@pitter/server'
import { configureControlHelper, prepareDesktopProcess, firstWindowPaint, privateData } from './prepare-process.js'
import {
  app,
  dialog,
  BrowserWindow,
  ipcMain,
  Menu,
  Notification,
  powerMonitor,
  powerSaveBlocker,
  protocol,
  screen,
  session,
} from 'electron'
import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createBrowserHost } from './browser-host.js'
import { listenBrowser } from './browser-ipc.js'
import { awakeFile, createCaffeinate } from './caffeinate.js'
import { listenCaffeinate } from './caffeinate-ipc.js'
import type { Cipher } from './login-store.js'
import {
  EXTENSION_SHOW,
  PASSWORD_OFFERS,
  PASSWORD_UNFILLED,
  BROWSER_HOVER,
  NETWORK_GET,
  NETWORK_SET,
  BROWSER_FOCUS,
  COMMAND_CHANNEL,
  MAIL_LINK,
  NOTIFY_CHANNEL,
  REMOTE_CONNECT,
  REMOTE_GET,
  TOKEN_GET,
  type DesktopCommand,
} from './commands.js'
import {
  WINDOWS_APP_ID,
  isFileOf,
  isRemoteMode,
  loadRemote,
  normalizeServerUrl,
  pageUrl,
  sameOrigin,
  saveRemote,
} from './remote.js'
import { startupModeItems } from './startup-mode.js'
import { importOldData } from './import-old-data.js'
import { knowledgeParts } from './knowledge-reader.js'
import { isHidden } from './hidden.js'
import { mailLink } from './mail-link.js'
import { createKeychain } from './keychain.js'
import { keyName } from './old-key.js'
import { desktopOwner } from './passwords/owner.js'
import { listenDesktop, listenRemoteUpdates, remoteTrack } from './desktop-ipc.js'
import { startUpdates } from './updates.js'
import { askRecovery, boundedQuit, watchWindow } from './window-recovery.js'
import { guardLeave } from './leave.js'
import { APP_TITLE, buildMenu } from './menu.js'
import { captureMenus } from './menu-list.js'
import { scrcpyJarPath } from './scrcpy-jar.js'
import { videoEnginePath } from './video-engine.js'
import { desktopAlerts, electronShow, remoteNotice, type DesktopNotice } from './notify.js'
import { installShortcuts } from './desktop-shortcuts.js'
import { createTray, trayHosts } from './tray.js'
import { tellTrackpad, watchTrackpad } from './swipe/trackpad.js'
import { systemMedia } from './system-media.js'
import { followBackground, loadState, MIN_SIZE, restoreState, saveState } from './window-state.js'

const ownData = prepareDesktopProcess()
const times = startupTimes(process.getCreationTime() ?? Date.now(), app.getVersion())
const here = fileURLToPath(new URL('.', import.meta.url))
const ko = () => (app.getLocale() || app.getPreferredSystemLanguages()[0] || '').startsWith('ko')
const hidden = isHidden(process.env, app.isPackaged)
// On macOS, safeStorage picks the keychain item by app name. A separate test build does not open the installed app's key.
// The name on screen comes from APP_TITLE and Info.plist.
const macBuild = process.platform === 'darwin' && app.isPackaged
const isolatedMacBuild = macBuild && !!ownData
app.setName(macBuild ? keyName(process.execPath, isolatedMacBuild) : APP_TITLE)
app.setPath('userData', ownData ?? join(app.getPath('appData'), APP_TITLE))
app.setAboutPanelOptions({ applicationName: APP_TITLE })
if (process.platform === 'win32' && !isStoreBuild()) app.setAppUserModelId(WINDOWS_APP_ID)

// Copy the data from when it was named krill before the lock creates files in the new folder.
if (!ownData && !importOldData(join(app.getPath('appData'), 'krill'), app.getPath('userData'), ko)) process.exit(1)

// On Windows quit can race with whenReady. A second server would replace the first instance's cli.json.
if (!app.requestSingleInstanceLock()) process.exit(0)
times.mark('lock')

// Can be registered only before the app is ready. Files can be read only in the preview session.
protocol.registerSchemesAsPrivileged([
  { scheme: DOC_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
])

let server: PitterServer | undefined
let win: BrowserWindow | undefined
let quitting = false
let leave: ReturnType<typeof guardLeave> | undefined
let update: ReturnType<typeof startUpdates> | undefined
const sessionToken = randomBytes(32).toString('hex')
const stateFile = () => join(app.getPath('userData'), 'window-state.json')
const webRoot = () => (app.isPackaged ? join(process.resourcesPath, 'web') : join(here, '../../web/dist'))
const daemonFile = () => join(app.isPackaged ? process.resourcesPath : here, 'daemon', 'daemon.mjs')
const asset = (name: string) =>
  app.isPackaged ? join(process.resourcesPath, 'assets', name) : join(here, '../assets', name)
const desktop = desktopOptions(join(app.getPath('userData'), 'desktop-options.json'))
const remoteFile = join(app.getPath('userData'), 'remote.json')
const remote = isRemoteMode(process.platform, process.env, remoteFile)
const network = remote ? undefined : desktopNetwork(join(app.getPath('userData'), 'network.json'), app.commandLine)
let voice: ReturnType<typeof installShortcuts>
let remoteUrl: string | undefined
let remoteStarted = false
let splash: Splash | undefined
const origin = () => (remote ? (remoteUrl ?? '') : (URL.parse(server?.url ?? '')?.origin ?? ''))
/** Keeps tests from reading the real browsers on this Mac. */
const browsersHome = hidden ? join(app.getPath('userData'), 'home') : homedir()
const connectPage = (q?: Record<string, string>) => pageUrl(asset('connect.html'), q)
const testCipher = Number(process.env.PITTER_TEST_CIPHER ?? 0)
/**
 * The key that encrypts my logins is kept in the keychain just for Pitter. Used only by the installed app.
 * If a development run created a key with the same name, the installed app would show a dialog every time it opens that key.
 */
const packed = app.isPackaged ? createKeychain({ mac: macBuild, isolated: isolatedMacBuild }) : undefined
const keychain: Cipher | undefined = packed
  ? packed.cipher
  : testCipher && hidden
    ? // Tests only reverse the characters instead of using the keychain. The value is how long opening takes (ms).
      {
        seal: async (text) => Buffer.from(text).map((b) => b ^ 0x5a) as Buffer,
        open: async (data) => {
          await new Promise((r) => setTimeout(r, testCipher))
          return Buffer.from(data.map((b) => b ^ 0x5a)).toString()
        },
      }
    : undefined
/** Number of keychain operations waiting for an answer. After a new install, macOS shows a dialog and holds them until it is answered. */
let asking = 0
const ask = <T>(work: Promise<T>) => {
  asking++
  return work.finally(() => asking--)
}
const cipher: Cipher | undefined = keychain && {
  seal: (text) => ask(keychain.seal(text)),
  open: (data) => ask(keychain.open(data)),
}
if (!remote) watchTrackpad(join(app.isPackaged ? process.resourcesPath : join(here, 'native'), 'trackpad.node'))
const browser = remote
  ? undefined
  : createBrowserHost({
      window: () => win,
      focused: (pageId, spaceId) => win?.webContents.send(BROWSER_FOCUS, pageId, spaceId),
      downloadsDir: join(app.getPath('userData'), 'browser-downloads'),
      ko,
      command: (key) => send(`browser-${key}`),
      hover: (pageId, url) => win?.webContents.send(BROWSER_HOVER, pageId, url),
      search: () => server?.browser.search ?? 'google',
      preload: join(here, 'browser-preload.cjs'),
      passkeyPreload: join(here, 'passkey-preload.cjs'),
      systemMedia: hidden ? { has: () => true, ask: () => Promise.resolve(true) } : systemMedia,
      loginFile: join(app.getPath('userData'), 'browser-login'),
      cipher,
      passwordFile: join(app.getPath('userData'), 'browser-passwords'),
      // Keeps tests from asking for the user's fingerprint.
      owner: hidden ? { check: async () => 'none', confirm: async () => true } : desktopOwner(here),
      passwordOffers: (all) => win?.webContents.send(PASSWORD_OFFERS, all),
      passwordUnfilled: (pageId) => win?.webContents.send(PASSWORD_UNFILLED, pageId),
      extensions: {
        files: here,
        dir: app.getPath('userData'),
        quiet: hidden,
        home: browsersHome,
        show: (pageId) => win?.webContents.send(EXTENSION_SHOW, pageId),
      },
    })
const alerts = desktopAlerts({
  focused: () => !!win && win.isVisible() && win.isFocused(),
  show: electronShow(Notification),
  open: showWindow,
})

/** Quitting now would interrupt an agent, a task or a browser page on this computer. */
const busy = async () => !!browser?.busy() || !!(await server?.busy())

/** Remote mode: returns to the connection screen to take the address again. */
function changeServer(): void {
  showWindow()
  leave?.load(connectPage())
}

const send = (cmd: DesktopCommand) => {
  if (!win) return showWindow()
  // Even for a command called while viewing a browser page, the Pitter screen takes the input that follows (address, Esc).
  if (cmd !== 'reload') win.webContents.focus()
  win.webContents.send(COMMAND_CHANNEL, cmd)
}

function windowArguments() {
  return [
    ...(server?.openLocalProject && !remote ? ['--pitter-projects=1'] : []),
    ...(remote ? ['--pitter-remote=1'] : []),
    ...(voice ? ['--pitter-voice=1'] : []),
    `--pitter-version=${app.getVersion()}`,
  ]
}

function showWindow(checksTarget?: string, query?: string): void {
  if (win) {
    if (query) send(`notification:${query}`)
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    if (typeof checksTarget === 'string') send(`checks:${checksTarget}`)
    return
  }
  if (!server && !remoteStarted) return splash?.focus()
  const restored = restoreState(
    loadState(stateFile()),
    screen.getAllDisplays().map((d) => d.workArea),
  )
  const w = new BrowserWindow({
    ...restored.bounds,
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    show: false,
    title: APP_TITLE,
    // Without a title bar, the screen's tab bar (40px) is the top of the window. The space taken by the window buttons comes from CSS env(titlebar-area-*).
    titleBarStyle: 'hidden',
    trafficLightPosition: { x: 16, y: 13 },
    // Windows buttons: the background shows the screen through, and the symbols are a gray visible in both light and dark themes.
    titleBarOverlay: { color: '#00000000', symbolColor: '#858a94', height: 40 },
    backgroundColor: restored.background,
    webPreferences: {
      preload: join(here, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      additionalArguments: windowArguments(),
    },
  })
  bindTabSwitch(w.webContents, () => w.webContents)
  const background = followBackground(w, restored.background)
  win = w
  voice?.bind(w)
  browser?.windowMade(w)
  watchWindow(w, {
    quitting: () => quitting,
    quit: () => app.quit(),
    warn: (message) => console.warn('[pitter]', message),
    ask: (crashed, signal) => askRecovery(dialog, w, ko(), crashed, signal),
  })
  // Never navigate away from the Pitter screen. Outside links open in the default browser.
  w.webContents.on('will-navigate', (e, url) => {
    if (new URL(url).origin !== origin()) e.preventDefault()
  })
  // Chat visuals appear in an isolated frame (srcdoc). The frame stays on the document it was given and goes nowhere.
  w.webContents.on('will-frame-navigate', (e) => {
    if (!e.isMainFrame && !/^about:(srcdoc|blank)(#|$)/.test(e.url)) e.preventDefault()
  })
  if (remote)
    // If the remote Pitter server cannot be reached, return to the connection screen and show why.
    w.webContents.on('did-fail-load', (_e, code, _desc, url, isMain) => {
      if (!isMain || code === -3 || !remoteUrl || !sameOrigin(url, remoteUrl)) return
      void w.loadURL(connectPage({ error: 'unreachable', url: remoteUrl }))
    })
  w.webContents.setWindowOpenHandler(({ url }) => {
    const mail = remote ? undefined : mailLink(url)
    if (mail) w.webContents.send(MAIL_LINK, mail)
    void openExternalLink(url)
    return { action: 'deny' }
  })
  // When the screen reloads, detach the placed browser pages. The new screen reports their bounds again.
  w.webContents.on('did-start-navigation', (d) => {
    if (d.isMainFrame && !d.isSameDocument) browser?.detachAll()
  })
  leave = guardLeave(w, {
    ko,
    quitting: () => quitting,
    stay: () => void (quitting = false),
    back: () => update?.stay(),
    quit: () => app.quit(),
    show: () => void (hidden || showWindow()),
  })
  w.once('ready-to-show', () => {
    if (restored.maximized) w.maximize()
    if (!hidden) w.show()
    splash?.close()
    times.painted(join(app.getPath('userData'), 'startup-times.json'))
  })
  // On a Windows shutdown or logoff, before-quit does not come. Keep close from being turned into hide.
  w.on('session-end', () => {
    quitting = true
  })
  w.on('close', (e) => {
    saveState(stateFile(), { ...w.getNormalBounds(), maximized: w.isMaximized(), background: background() })
    if (!quitting && process.platform !== 'darwin' && !desktop.get().minimizeToTrayOnClose) {
      quitting = true
      e.preventDefault()
      setImmediate(() => app.quit())
      return
    }
    // Keep the renderer alive for remote notifications and global voice input.
    if ((remote || voice?.enabled()) && !quitting) {
      e.preventDefault()
      w.hide()
      return
    }
    if (leave?.deferClose()) return e.preventDefault()
    // Detach the pages from the window so they do not disappear with it.
    browser?.detachAll()
  })
  w.on('closed', () => {
    win = undefined
    leave = undefined
    // Without a window, leave the Dock and stay only in the menu bar.
    if (!quitting && (remote || desktop.get().showMenuBarIcon)) app.dock?.hide()
  })
  if (!hidden) void app.dock?.show()
  const path =
    typeof checksTarget === 'string' ? '/?checks=' + encodeURIComponent(checksTarget) : query ? '/?' + query : '/'
  if (remote) void w.loadURL(remoteUrl ? remoteUrl + path : connectPage())
  // The HTTP cache outlives an update and may still hold the page of the previous version, so skip it.
  else void w.loadURL(server!.url + path, { extraHeaders: 'pragma: no-cache\n' })
}

app.on('second-instance', () => showWindow())
app.on('activate', () => showWindow())
// Closing all windows does not quit (the app stays in the tray).
app.on('window-all-closed', () => {})
app.on('before-quit', () => {
  quitting = true
})
const finishQuit = boundedQuit({
  flush: () => browser?.flush(),
  close: async () => {
    await server?.close()
  },
  warn: (message) => console.warn('[pitter]', message),
  finish: (forced) => {
    server = undefined
    if (forced) app.exit(0)
    else app.quit()
  },
})
app.on('will-quit', (event) => {
  if (server) finishQuit(event)
})

// Electron keeps the process until keychain operations end. All cleanup is done by now, so exit without waiting for an answer.
app.on('quit', () => {
  if (asking) process.kill(process.pid, 'SIGKILL')
})

void app
  .whenReady()
  .then(startDesktop)
  .catch((error: unknown) => startupError(error, app.isReady() && ko(), hidden ? undefined : dialog, app, splash))

/** Lets the start window appear, because the server starts on this thread, and installs a new version if the user chose that. */
async function showSplash() {
  installMainPermissions(session.defaultSession, () => win?.webContents, origin)
  update = app.isPackaged && !hidden ? startUpdates(ko(), desktop.get, showWindow, () => win, origin, busy) : undefined
  // A hidden test app expects the main window to be its first one.
  if (hidden && process.env.PITTER_TEST_SPLASH !== '1') return
  splash = openSplash((q) => pageUrl(asset('splash.html'), q), ko(), hidden)
  await splash.shown
  times.mark('splash')
  await update?.atStart(splash, () => terminalsHeld(app.getPath('userData')))
}

async function startDesktop() {
  times.mark('ready')
  await showSplash()
  if (quitting) return
  const modeItems = startupModeItems(remote, remoteFile, ko)
  if (!hidden) voice = installShortcuts(here, ko(), remote, () => win, origin)
  if (remote) return startRemote(modeItems, update)
  const caffeinate = createCaffeinate({
    blocker: powerSaveBlocker,
    ...awakeFile(join(app.getPath('userData'), 'caffeinate.json')),
  })
  const unity = desktopUnity(ko(), () => win)
  const projects = projectDialogs(() => win, ko)
  configureControlHelper(here, app.isPackaged)
  const painted = firstWindowPaint()
  server = await startPitterServer({
    firstPaint: painted.promise,
    approveLocalProject: projects.approveLocalProject,
    game: unity,
    ...computerStop(here, hidden),
    ...desktopGoogle(ko, cipher),
    dataDir: privateData(app.getPath('userData')),
    // A hidden test instance must not touch the real bot folders.
    botsDir: join(browsersHome, '.pitter', 'bots'),
    sessionToken,
    webRoot: webRoot(),
    daemonFile: daemonFile(),
    daemonNode: join(
      app.isPackaged ? process.resourcesPath : here,
      app.isPackaged ? 'node' : process.platform === 'win32' ? 'native/windows' : 'native',
      process.platform === 'win32' ? 'node.exe' : 'node',
    ),
    // Keeps test runs from touching this Mac's tailscale settings or the installed app's external port.
    ...(hidden ? { tailscale: null, externalPort: 0, cloudflarePort: 0, browsersHome } : {}),
    scrcpyJarPath: scrcpyJarPath({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, here }),
    cliBundle: app.isPackaged ? join(process.resourcesPath, 'cli') : join(here, 'cli'),
    // build.mjs puts it next to main.mjs.
    sceneKit: join(here, 'scene'),
    videoEngine: videoEnginePath({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, here }),
    knowledge: {
      ...knowledgeParts(here),
      // Test runs do not open the user's knowledge folder.
      dir: hidden ? join(app.getPath('userData'), 'knowledge') : defaultKnowledgeDir(),
    },
    ...(cipher ? { secrets: cipher } : {}),
    // build.mjs puts it next to main.mjs.
    mail: { cleaner: { worker: join(here, 'mail/clean-worker.mjs') } },
    alertLang: () => (ko() ? 'ko' : 'en'),
    onAlert: alerts,
    onLocalWork: (n) => caffeinate.working(n),
    sleepEvents: powerMonitor,
    // Sleep prevention can be viewed and changed from the phone too.
    awake: { get: () => caffeinate.get(), set: (s) => caffeinate.set(s) },
    menus: captureMenus(!!update, (korean) => startupModeItems(remote, remoteFile, () => korean)),
    ...(browser ? { browser } : {}),
  })
  times.mark('server')
  // Not awaited, because it lasts until the user answers if macOS asks for confirmation.
  if (cipher && packed?.move) void ask(packed.move(app.getPath('userData'), cipher, server.resealSecrets))
  // Accepts only requests from the main frame of the Pitter server screen (other origins, subframes and browser pages are rejected).
  const fromPitter = (e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => {
    const frame = e.senderFrame
    return (
      !!server &&
      !!frame &&
      e.sender === win?.webContents &&
      frame === e.sender.mainFrame &&
      URL.parse(frame.url)?.origin === new URL(server.url).origin
    )
  }
  ipcMain.on(TOKEN_GET, (e) => {
    e.returnValue = fromPitter(e) ? sessionToken : ''
  })
  listenBrowser(browser, fromPitter)
  listenUnity(fromPitter, unity)
  projects.listen(fromPitter, server.openLocalProject)
  listenAssistantLock(fromPitter)
  powerMonitor.on('resume', () => server?.wake())
  // The command that opens agent spaces arrives in stage 2. Only test windows take out the service to check it.
  if (hidden)
    Object.assign(globalThis, {
      pitterBrowser: server.browser,
      pitterBrowserHost: browser,
      pitterTrackpad: tellTrackpad,
      pitterAgents: server.browserAgents,
    })
  ipcMain.handle(NETWORK_GET, (e) => (fromPitter(e) ? network?.get() : undefined))
  ipcMain.handle(NETWORK_SET, (e, value: unknown) => (fromPitter(e) ? network?.save(value) : undefined))
  listenCaffeinate(ipcMain, fromPitter, caffeinate)
  Menu.setApplicationMenu(buildMenu(send, ko(), { browser: true, update, modeItems }))
  let tray: ReturnType<typeof createTray> | undefined
  function syncTray() {
    if (process.platform === 'darwin' && !desktop.get().showMenuBarIcon) {
      tray?.destroy()
      tray = undefined
      if (!hidden) void app.dock?.show()
      return
    }
    tray ??= createTray({
      voice,
      update,
      iconPath: asset(process.platform === 'win32' ? 'tray.png' : 'trayTemplate.png'),
      modeItems,
      ko: ko(),
      open: showWindow,
      quit: () => app.quit(),
      hosts: () => trayHosts(server?.url, sessionToken),
    })
  }
  syncTray()
  listenDesktop(desktop, update, fromPitter, syncTray, server.localPreviewPath)
  showWindow()
  times.mark('window')
  painted.observe(win)
  if (update) win?.webContents.once('did-finish-load', update.confirm)
}

/** Starts remote mode: opens a window at the saved address (or PITTER_REMOTE_URL for tests). */
function startRemote(modeItems: ReturnType<typeof startupModeItems>, update?: ReturnType<typeof startUpdates>): void {
  remoteStarted = true
  const preset = process.env.PITTER_REMOTE_URL ? normalizeServerUrl(process.env.PITTER_REMOTE_URL) : undefined
  remoteUrl = preset && 'url' in preset ? preset.url : loadRemote(remoteFile)
  listenRemoteUpdates(update, () => win?.webContents, origin)
  // The connection screen IPC accepts only requests from the connection screen in the app.
  const fromConnect = (e: Electron.IpcMainInvokeEvent) => isFileOf(e.senderFrame?.url, connectPage())
  ipcMain.handle(REMOTE_GET, (e) => (fromConnect(e) ? remoteUrl : undefined))
  ipcMain.handle(REMOTE_CONNECT, (e, input: unknown) => {
    if (!fromConnect(e)) return 'invalid'
    const n = normalizeServerUrl(String(input))
    if ('error' in n) return n.error
    remoteUrl = n.url
    saveRemote(remoteFile, remoteUrl)
    void win?.loadURL(n.pairCode ? `${remoteUrl}/pair?code=${n.pairCode}` : `${remoteUrl}/`)
    return undefined
  })
  ipcMain.on(NOTIFY_CHANNEL, (e, n: DesktopNotice) => {
    // Only the screen of the remote Pitter server may show notifications.
    if (!remoteUrl || !sameOrigin(e.senderFrame?.url, remoteUrl)) return
    alerts(remoteNotice(n))
  })
  Menu.setApplicationMenu(
    buildMenu(send, ko(), {
      modeItems,
      changeServer,
      update,
      ...(update ? { track: remoteTrack(desktop, update) } : {}),
      ...(process.platform !== 'darwin'
        ? {
            trayOnClose: {
              checked: desktop.get().minimizeToTrayOnClose,
              set: (checked: boolean) => desktop.save({ minimizeToTrayOnClose: checked }),
            },
          }
        : {}),
    }),
  )
  createTray({
    voice,
    update,
    // The Windows taskbar does not recolor macOS template images (black), so use the colored mark.
    iconPath: asset(process.platform === 'win32' ? 'tray.png' : 'trayTemplate.png'),
    ko: ko(),
    open: showWindow,
    quit: () => app.quit(),
    modeItems,
    changeServer,
  })
  showWindow()
  if (update) win?.webContents.once('did-finish-load', update.confirm)
}
