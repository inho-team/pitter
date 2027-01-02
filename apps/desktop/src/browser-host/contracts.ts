import {
  BROWSER_PERMISSIONS,
  type BrowserPermission,
  type BrowserAct,
  type BrowserDownload,
  type BrowserFound,
  type BrowserSearch,
  type PageAsk,
  type PasswordOffer,
  type PageKey,
  DEVICE_UNREACHABLE,
  isLoopbackHost,
} from '@pitter/protocol'
import { type BrowserHost, type BrowserHostEvents, type RouteFailure, type RouteProxy } from '@pitter/server'
import { BrowserWindow, WebContentsView, type DownloadItem, type Session, type WebContents } from 'electron'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createDevToolsDocks } from '../browser-devtools.js'
import { createExtensions } from '../extensions/index.js'
import { type Emulation } from '../browser-emulate.js'
import { createPasswords } from '../passwords/index.js'
import type { Owner } from '../passwords/owner.js'
import { type Passkeys } from '../passkeys/requests.js'
import { type Cipher, type Login, type LoginStore } from '../login-store.js'

export type Page = {
  id: string
  spaceId: string
  owner: 'user' | 'agent'
  /** Where cookies and logins are kept. One per space for agents, one per profile for me. */
  jar: string
  view: WebContentsView
  placed: boolean
  /** Navigated from the address bar but not placed yet, so give it focus when it is placed. */
  wantsFocus?: boolean
  /** Address to open after saved logins are restored. */
  next?: string
  /** When the agent page becomes able to take CDP commands. */
  ready?: Promise<void>
  /** On the blank page shown before opening the address. */
  blank?: true
  /** When the user last pressed, and whether that press opened a new window. */
  input: { at: number; popup: boolean }
  emulation: Emulation
  applyingDisplay?: Promise<void>
  /** Bounds reported by the screen. The emulated screen is centered inside them. */
  area?: Rect
  /** Showing a video or similar in the full window. */
  full?: true
  /** Fit to width is on for the site. */
  fit?: true
  /** The dialog waiting for an answer. One at a time. Requests for the same login share one answer. */
  ask?: { view: PageAsk; key: string; answer: ((a: AskAnswer) => void)[] }
  /** After a dialog is dismissed, show no more until the user touches the page again. */
  quiet?: true
  /** Questions waiting for the one before them to finish. */
  turns: (() => void)[]
  /** Goes up each time the document changes. */
  doc: number
  /** When the wheel last changed the zoom. */
  wheel?: number
  /** Minutes in a row not viewed. Time while the computer sleeps does not count. */
  hidden: number
  /** Text was typed in this document, or it is the response to a submitted form, or it uses the camera or microphone. Unloading would lose it. */
  dirty?: true
  /** Navigating because a form was just submitted. */
  post?: true
  /** When sound last stopped. */
  quietAt?: number
  /** Closes the list of saved logins. Only on my tabs. */
  hideLogins?: () => void
  /** Requests waiting for a passkey. None on previews. */
  passkeys?: Passkeys
  /** Why the proxy that opens another device's localhost could not fetch this document. */
  unrouted?: RouteFailure
  /** The last blocked certificate. */
  cert?: { host: string; fingerprint: string }
}
/** Where the default profile's cookies are kept. Other profiles add an id. */
export const ME = 'me'
/** Worktree file previews. They share one session cut off from the outside, and each document has its own origin, so storage is separate. */
export const DOCS = 'docs'
/** Addresses that do not go outside. The last two are Chromium's PDF viewer and the resources of that screen. */
export const DOC_INSIDE =
  /^(data:|blob:|devtools:|chrome-extension:\/\/mhjfbmdgcfjbbpaeojofohoefgiehjai\/|chrome:\/\/(resources|theme)\/)/
/** Length of dictated text inserted at once. */
export const DICTATION_MAX = 20_000
/** via: pages that open localhost on another device. Kept apart per device so cookies do not mix with this computer's localhost. */
export const jarOf = (profile?: string, via?: string) =>
  `${ME}${profile ? `-${profile}` : ''}${via ? `${AT}${createHash('sha256').update(via).digest('hex').slice(0, 16)}` : ''}`
export const AT = '-at-'
/** Where the profile's cookies are kept, without the device. */
export const baseOf = (jar: string) => jar.split(AT)[0]!
export const isMine = (jar: string) => jar === ME || jar.startsWith(`${ME}-`)
export type AskAnswer = {
  ok: boolean
  text?: string | undefined
  user?: string | undefined
  password?: string | undefined
  always?: boolean | undefined
}
export type NewAsk<T = PageAsk> = T extends unknown ? Omit<T, 'id'> : never
export type Rect = { x: number; y: number; width: number; height: number }

/** Allowed without asking. Usable only from a user action and gives out no information. */
export const SAFE_PERMISSIONS = new Set([
  'clipboard-sanitized-write',
  'pointerLock',
  'fullscreen',
  // Embedded frames of other sites using their own cookies (social login), and keeping stored data from being cleared. Same as orca.
  'storage-access',
  'persistent-storage',
])
/** Navigation the user stopped (including being replaced by a new one). Not an error. */
export const ERR_ABORTED = -3

/** New windows and other apps can open only within this time after a press. Login popups sometimes wait for a server reply before opening. */
export const GESTURE_MS = 5000

/** Permissions to ask the user about while an agent uses the page. Others, such as notifications, are denied without asking. */
export const AGENT_ASKS = new Set(['camera', 'microphone', 'geolocation', 'clipboard-read'])
export const CLOSE_READ_MS = 300
/** How long to wait for an account to be chosen on a security key (same as orca). */
export const ACCOUNT_MS = 60_000
/** Keeps a frozen tab from blocking the other logins when saving. */
export const SAVE_READ_MS = 1000

/** One turn of the wheel sends several events. Change only one step per this interval. */
export const WHEEL_MS = 80
/** Site icon. Not downloaded if large or slow. */
export const ICON_MAX = 256 * 1024
export const ICON_MS = 5000
export const ICONS_KEPT = 200

export const isPermission = (k: string): k is BrowserPermission =>
  (BROWSER_PERMISSIONS as readonly string[]).includes(k)
/** Names that Electron calls differently. */
export const SAME_AS: Record<string, BrowserPermission> = {
  midiSysex: 'midi',
  'local-network-access': 'local-network',
  'loopback-network': 'local-network',
}

/** Requested devices (video, audio) in our names. Anything unknown is left as is so the request is denied. */
export const mediaKinds = (types: readonly string[] | undefined) =>
  (types ?? []).map((t) => (t === 'video' ? 'camera' : t === 'audio' ? 'microphone' : t))

/** Mark that the file came from the internet. macOS checks a downloaded app on opening only if it is there. Electron does not leave it by itself. */
export function markDownloaded(path: string): void {
  if (process.platform !== 'darwin') return
  const value = `0081;${Math.floor(Date.now() / 1000).toString(16)};Pitter;`
  execFile('/usr/bin/xattr', ['-w', 'com.apple.quarantine', value, path], (e) => {
    if (e) console.error('[pitter] Could not mark the downloaded file as quarantined')
  })
}

/** Margin captured around the picked element (CSS px). */
export const SHOT_PAD = 8
export const isCopy = (k: Electron.Input) =>
  k.code === 'KeyC' &&
  !k.shift &&
  !k.alt &&
  (process.platform === 'darwin' ? k.meta && !k.control : k.control && !k.meta)
export const NOTHING_TO_COPY = `(() => {
  const e = document.activeElement
  if (e && (e.isContentEditable || /^(INPUT|TEXTAREA|SELECT|CANVAS|IFRAME|EMBED|OBJECT)$/.test(e.tagName))) return false
  return String(getSelection()) === ''
})()`
/** Limit for waiting until the screen is repainted. Past it an old screen could be captured, so nothing is captured. */
export const REPAINT_MS = 3000
/** Id of an execution world that does not mix with the page's code. */
export const SHOT_WORLD = 901

/** Waits until the screen has repainted a few times so the highlight just turned off is not in the image. false if not painted within the limit. */
export async function repainted(wc: WebContents): Promise<boolean> {
  const code = 'new Promise((r) => { let n = 4; const f = () => (--n ? requestAnimationFrame(f) : r()); f() })'
  let limit: NodeJS.Timeout | undefined
  const done = await Promise.race([
    wc.executeJavaScriptInIsolatedWorld(SHOT_WORLD, [{ code }]).then(
      () => true,
      () => false,
    ),
    new Promise<boolean>((r) => (limit = setTimeout(() => r(false), REPAINT_MS))),
  ])
  clearTimeout(limit)
  return done
}

/** Requests that extensions can see and change. */
export const WEB_REQUESTS = ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*']

export type DesktopBrowserHost = BrowserHost & {
  /** Places my page in the bounds in the Pitter window. null detaches it. */
  place(pageId: unknown, bounds: unknown): void
  /** The page's current screen (data URL). Used for my pages covered by a menu, and for view-only agent pages. */
  capture(pageId: unknown): Promise<string>
  /** Inserts dictated text into the focused input of the placed page. */
  insertText(pageId: unknown, text: unknown): Promise<boolean>
  /** The screen manages saved passwords. Only requests from this app's windows are passed on. */
  passwords(act: unknown): Promise<unknown>
  /** The screen manages extensions. Only requests from this app's windows are passed on. */
  extensions(act: unknown, screen: WebContents): Promise<unknown>
  /** A new app window was created. */
  windowMade(w: BrowserWindow): void
  /** Detaches all placed pages. The pages stay alive. */
  detachAll(): void
  /** Acts as if one minute passed and unloads tabs not viewed for long. */
  tick(minutes?: number): Promise<void>
  /** Saves my logins before quitting. */
  flush(): Promise<void>
  /** Quitting now would lose a download or something typed in a page. */
  busy(): boolean
}

/** Bounds name for docked developer tools. Comes the same way as page bounds. */
export const DEVTOOLS = 'devtools:'
/** Panel an extension opened beside the page. */
export const PANEL = 'panel:'

/** Most downloads reported to the screen, and the interval between reports while downloading. */
export const MAX_DOWNLOADS = 50
export const PROGRESS_MS = 300
/** Limit for waiting for the match count. */
export const FIND_MS = 3000

/** Certificates can be trusted and opened only for this computer (same as orca). */
export const isLoopback = isLoopbackHost
/** The proxy could not connect the CONNECT (ERR_TUNNEL_CONNECTION_FAILED). */
export const TUNNEL_FAILED = -111
export const ROUTE_ERRORS: Record<RouteFailure, { code: number; text: string }> = {
  refused: { code: -102, text: 'ERR_CONNECTION_REFUSED' },
  blocked: { code: -20, text: 'ERR_BLOCKED_BY_CLIENT' },
  unreachable: { code: DEVICE_UNREACHABLE, text: 'ERR_PROXY_CONNECTION_FAILED' },
}

export type Opening = Parameters<BrowserHost['open']>[0]
export type Act<K extends BrowserAct['do']> = Extract<BrowserAct, { do: K }>
export type HostOptions = {
  window: () => BrowserWindow | undefined
  /** Focus entered the placed page. spaceId is given only for a page of an agent space. */
  focused: (pageId: string, spaceId?: string) => void
  /** Folder for downloads of agent spaces. Deleted when the space closes. */
  downloadsDir: string
  ko: () => boolean
  /** File where my logins are stored encrypted. Not saved without cipher. */
  /** Shortcuts pressed while viewing a page that the Pitter screen should take. */
  command: (key: 'find' | 'address' | 'history' | 'pick' | 'copy') => void
  /** The mouse moved over a link. Empty string when it leaves. */
  hover: (pageId: string, url: string) => void
  search: () => BrowserSearch
  /** Preload file attached to pages of my tabs. */
  preload: string
  /** Preload file that reports whether a passkey is awaited. Attached to agent pages too. */
  passkeyPreload: string
  /** Checks whether macOS allowed this app the camera or microphone, and asks the first time. */
  systemMedia: { has(kind: string): boolean; ask(kind: string): Promise<boolean> }
  loginFile: string
  cipher: Cipher | undefined
  /** File where saved passwords are kept. Other profiles add an id. */
  passwordFile: string
  owner: Owner
  /** The login asked about saving has changed. */
  passwordOffers: (all: PasswordOffer[]) => void
  passwordUnfilled: (pageId: string) => void
  extensions: {
    /** Folder with the bundle and preloads, and folder for the list and data. */
    files: string
    dir: string
    quiet: boolean
    /** Home folder with the data of other browsers to import extensions from. */
    home: string
    /** The extension asks to bring this tab to the front. */
    show: (pageId: string) => void
  }
}
export type HostState = {
  opts: HostOptions
  events: BrowserHostEvents | undefined
  stage: BrowserWindow | undefined
  downloadSeq: number
}
export interface HostRuntime {
  readonly pages: Map<string, Page>
  readonly taken: Set<string>
  readonly lent: Map<string, boolean>
  readonly staged: (p: Page) => boolean
  readonly sizes: Map<string, { width: number; height: number }>
  readonly byUser: (p: Page) => boolean
  readonly origins: Map<string, Set<string>>
  readonly visited: (spaceId: string) => Set<string>
  readonly naps: Map<string, { index: number; entries: Electron.NavigationEntry[] }>
  readonly docks: ReturnType<typeof createDevToolsDocks>
  readonly sessions: Map<string, { ses: Session; items: Set<DownloadItem> }>
  readonly downloads: Map<string, { view: BrowserDownload; item: DownloadItem; path: string }>
  readonly tellDownloads: (now?: boolean) => void
  readonly trusted: Set<string>
  readonly openAsk: (p: Page, view: NewAsk, answer: (a: AskAnswer) => void, key?: string) => boolean
  readonly settle: (p: Page, a: AskAnswer) => void
  readonly takeDialogs: (p: Page) => void
  readonly pageOf: (wc: WebContents | null) => Page | undefined
  readonly live: (pageId: string) => Electron.WebContents | undefined
  readonly placeable: (pageId: unknown) => Page | undefined
  readonly detach: (p: Page) => void
  readonly fit: (p: Page) => void
  readonly toStage: (p: Page) => void
  readonly offStage: (p: Page) => void
  readonly forget: (p: Page) => boolean
  readonly origin: (url: string) => string
  readonly recent: (p: Page) => boolean
  readonly seen: (p: Page) => boolean
  readonly askOver: (p: Page, view: NewAsk) => Promise<AskAnswer>
  readonly spaceAnswers: Map<string, boolean>
  readonly answered: (spaceId: string, from: string, kind: string) => boolean | undefined
  readonly ask: (p: Page, kinds: string[], from: string) => Promise<boolean>
  readonly bySystem: (kinds: string[]) => Promise<boolean>
  readonly askMedia: (p: Page, kinds: string[], from: string) => Promise<boolean>
  readonly askForAgent: (p: Page, kinds: string[], from: string) => Promise<boolean>
  readonly askApp: (p: Page, from: string, target: string | undefined) => Promise<boolean>
  readonly askAccount: (d: Electron.SelectWebauthnAccountDetails) => Promise<string | null>
  readonly dropAccounts: (p: Page) => false | void
  readonly agent: string
  readonly mode: () => 'native' | 'clean'
  readonly sessionOf: (spaceId: string, owner: Page['owner']) => Session
  readonly takeRoute: (ses: Session, via: string) => Promise<RouteProxy>
  readonly signIn: (ses: Session, route: RouteProxy) => Promise<void>
  readonly isRoute: (auth: { isProxy: boolean; host: string; port: number }, route: RouteProxy | undefined) => boolean
  readonly vias: Map<string, string>
  readonly routes: Map<string, Promise<RouteProxy>>
  readonly proxies: WeakMap<Electron.Session, RouteProxy>
  readonly unrouted: (p: Page, code: number) => RouteFailure | undefined
  readonly jarsOf: (profile?: string) => string[]
  readonly logins: Map<string, LoginStore & { storage: Login['storage'] }>
  readonly states: Map<string, 'locked' | 'off'>
  readonly note: (p: Page, limitMs: number) => Promise<void>
  readonly touch: (p: Page) => void
  readonly loginOf: (jar: string) => LoginStore & { storage: Login['storage'] }
  readonly loginFile: (jar: string) => string
  readonly passwords: ReturnType<typeof createPasswords>
  readonly profileOf: (jar: string) => string | undefined
  readonly move: (profile: string, swap: () => Promise<void>) => Promise<void>
  readonly held: Map<string, Map<string, Opening>>
  readonly ext: ReturnType<typeof createExtensions>
  readonly panels: Map<string, { view: WebContentsView; window?: BrowserWindow }>
  readonly unplacePanel: (d: { view: WebContentsView; window?: BrowserWindow }) => void
  readonly placePanel: (id: string, w: BrowserWindow, at: Rect | null) => void
  readonly add: (p: Pick<Page, 'id' | 'spaceId' | 'owner' | 'jar'>, webContents?: WebContents) => Page
  readonly askLeave: (p: Page, url: string) => Promise<void>
  readonly watch: (p: Page) => void
  readonly wheelZoom: (m: Electron.MouseWheelInputEvent) => 'in' | 'out' | undefined
  readonly openExternal: (url: string) => void
  readonly onKey: (p: Page, key: PageKey) => void
  readonly copyKey: (p: Page) => Promise<void>
  readonly openDevTools: (p: Page, to?: 'dock' | 'window' | 'close') => Promise<void>
  readonly lay: (p: Page) => void
  readonly emulate: (p: Page) => void
  readonly inspecting: Set<string>
  readonly releasing: Map<string, Promise<void>>
  readonly look: (p: Page, url: string, scheme: 'light' | 'dark' | undefined) => void
  readonly fitWidth: (p: Page) => void
  readonly icons: Map<string, Promise<{ type: string; data: Uint8Array } | undefined>>
  readonly fetchIcon: (
    url: string,
    jar: string,
    login: boolean,
  ) => Promise<{ type: string; data: Uint8Array<ArrayBuffer> } | undefined>
  readonly find: (wc: WebContents, a: { text: string; next?: boolean; back?: boolean }) => Promise<BrowserFound>
  readonly forgetSite: (p: Page) => Promise<void>
  readonly mute: (p: Page, on: boolean) => void
  readonly answerAsk: (p: Page, a: Act<'answer'>) => void
  readonly answerPasskey: (p: Page, a: Act<'passkey'>) => void
  readonly viewAs: (p: Page, id: Act<'view'>['id']) => void
  readonly areaIn: (w: BrowserWindow | undefined, bounds: unknown) => Rect | null | undefined
  readonly putPage: (p: Page, w: BrowserWindow, at: Rect) => void
  readonly unfinished: (p: Page) => boolean
  readonly canSleepAgent: (id: string) => Promise<boolean>
  readonly memoryCritical: () => boolean
  readonly sleep: (p: Page) => void
  readonly tick: (minutes?: number) => Promise<void>
  readonly go: (p: Page, url: string) => void
  readonly open: (o: Opening) => void
}
