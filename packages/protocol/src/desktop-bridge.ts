import type { AlertTarget } from './push.js'
import type { ExtensionAct, ExtensionNews, ExtensionReply } from './extensions.js'
import type { PasswordAct, PasswordOffer, PasswordReply } from './passwords.js'
import type { DesktopOptions, DesktopUpdate, DesktopUpdateBridge } from './desktop-options.js'
import type { VoiceBridge } from './global-voice.js'
import type { UnityStudioBridge, UnityStudioResult } from './game-engine.js'
import type { BrowserDocOpen } from './browser.js'
import type { AwakeSetting, AwakeState } from './awake.js'

/** main → screen commands (menu and shortcuts). */
export type DesktopCommand =
  | `notification:${string}`
  | `checks:${string}`
  | 'new-terminal'
  | 'new-browser'
  | 'reopen-tab'
  | 'close-tab'
  | 'tab-forward'
  | 'tab-back'
  | 'tab-commit'
  | 'settings'
  | 'reload'
  | 'quick-move'
  | BrowserCommand
/** Shortcuts pressed while viewing a browser page. The browser tab being viewed takes them. */
export type BrowserCommand = 'browser-find' | 'browser-address' | 'browser-history' | 'browser-pick' | 'browser-copy'
/** Saved passwords. Only in the Mac app's window, never through the server. */
export type PasswordBridge = {
  act<T extends PasswordAct>(a: T): Promise<PasswordReply<T['do']>>
  onOffers(cb: (all: PasswordOffer[]) => void): () => void
  /** A page where the chosen login could not be filled in. */
  onUnfilled(cb: (pageId: string) => void): () => void
}

/** Chrome extensions. Only in the Mac app's window, never through the server. */
export type ExtensionBridge = {
  act<T extends ExtensionAct>(a: T): Promise<ExtensionReply<T['do']>>
  onNews(cb: (n: ExtensionNews) => void): () => void
}

/** A new Pitter version not installed yet. ready means the installer has been downloaded. */
export type AppUpdate = Pick<DesktopUpdate, 'version' | 'ready'> & Partial<DesktopUpdate>
export type DesktopState = {
  options: DesktopOptions
  canCheck: boolean
  rosetta?: boolean
  update?: AppUpdate | undefined
}
export type NetworkState = {
  settings: { electronHttp1CompatibilityMode: boolean; httpProxyUrl: string; httpProxyBypassRules: string }
  restart: boolean
}

/** A cached screen can run in an older app with fewer capabilities. */
export type PitterBridge = {
  unity?: UnityStudioBridge
  unitySnapshot?: () => Promise<UnityStudioResult | null>
  onUnityChange?: (cb: () => void) => () => void
  assistantUnlock?(): number | null
  globalVoice?: VoiceBridge
  sessionToken: string
  appVersion: string
  platform: string
  openLocalProject?(): Promise<void>
  openPreview?(request: BrowserDocOpen): Promise<boolean>
  /** The path on this computer of a dropped or copied file (local desktop app only). Empty text if it did not come from a file. */
  filePath?(file: File): string
  /** Desktop app menu and shortcut commands (⌘T, ⌘⇧B, ⌘W, ⌘,, ⌘R). Absent in browsers. */
  onCommand?(cb: (cmd: DesktopCommand) => void): () => void
  /** Places a browser tab's page into its spot in the window (Mac app only). */
  browser?: {
    place(pageId: string, bounds: { x: number; y: number; width: number; height: number } | null): void
    /** The current screen (data URL). Empty text if it could not be captured. */
    capture(pageId: string): Promise<string>
    /** Puts the selected text or image (base64 PNG) on the clipboard. Returns whether it worked. Absent in old apps. */
    copy?(what: { text: string } | { png: string }): Promise<boolean>
    /** Inserts dictated text into the field selected on the page. Returns whether it worked. Absent in old apps. */
    insertText?(pageId: string, text: string): Promise<boolean>
    /** The hovered link. Empty text when the pointer leaves. Absent in old apps. */
    onHover?(cb: (pageId: string, url: string) => void): () => void
    /** Focus moved into the placed page. Absent in old apps. */
    onFocus?(cb: (pageId: string, spaceId?: string) => void): () => void
  }
  /** Absent in old apps and remote windows. */
  passwords?: PasswordBridge
  extensions?: ExtensionBridge
  /** A link pressed in a message (Mac app only). Absent in old apps. */
  mail?: { onLink(cb: (url: string) => void): () => void }
  /** Keep awake (desktop app only). */
  network?: { get(): Promise<NetworkState>; save(value: NetworkState['settings']): Promise<NetworkState | null> }
  updates?: DesktopUpdateBridge
  desktopOptions?: {
    act?: DesktopUpdateBridge['act']
    get(): Promise<DesktopState>
    patch(value: Partial<DesktopOptions>): Promise<DesktopState>
    check(): Promise<boolean>
    /** A new version was found or downloaded. Absent in old apps. */
    onUpdate?(cb: (news: AppUpdate | undefined) => void): () => void
  }
  caffeinate?: { get(): Promise<AwakeState>; set(s: AwakeSetting): Promise<AwakeState> }
  /** Remote desktop (Windows): a window attached to Pitter on the local Mac. */
  remote?: boolean
  /** OS notifications (remote desktop only). Not shown while the window is in front. */
  notify?(title: string, body: string, tag: string, sessionAlert?: boolean, target?: AlertTarget): void
}

type Shared = 'sessionToken' | 'appVersion' | 'platform' | 'onCommand' | 'updates'
type CommonBridge = Required<Pick<PitterBridge, Shared>> & { globalVoice: PitterBridge['globalVoice'] }
export type RemoteBridge = CommonBridge & {
  remote: true
  sessionToken: ''
  notify: NonNullable<PitterBridge['notify']>
}
export type LocalBridge = CommonBridge &
  Required<Omit<PitterBridge, Shared | 'globalVoice' | 'notify' | 'remote' | 'openLocalProject'>> &
  Pick<PitterBridge, 'openLocalProject'>

export type ConnectBridge = {
  current(): Promise<string | undefined>
  save(url: string): Promise<string | undefined>
}
