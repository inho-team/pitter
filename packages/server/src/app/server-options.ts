import { type DriveLogin } from '../connections/drive-service.js'
import { type KnowledgeFiles } from '../knowledge/knowledge.js'
import type { CalendarService } from '../schedule/calendar.js'
import type { BrowserHost } from '../browser/browser-host.js'
import { type ComputerGuard } from '../computer/computer-control.js'
import type { SecretBox } from '../shared/secret-box.js'
import { type MailOptions } from '../mail/mail.js'
import { type OnRoutes } from './external.js'
import { type EngineSpawn } from '../video/video.js'
import { type CaptureMenus } from '../capture/captures.js'
import type { Awake } from '../agents/awake-routes.js'
import { type TailscaleExec } from '../remote/tailscale.js'
import type { Post } from '../remote/native-push.js'
import { type DesktopAlert } from '../remote/alerts.js'
import { type Cloudflared } from '../remote/cloudflared.js'
import type { SleepEvents } from '../diagnostics/event-loop-stall.js'
export type PitterServerOptions = {
  /** Read-only local dashboard, enabled only with a trusted inbox and live permission checks. */
  fleetInbox?: import('../hosts/fleet-inbox.js').FleetInbox
  calendar?: CalendarService
  drive?: DriveLogin
  dataDir: string
  /** Where each bot keeps its folder. Without it, channel bots work directly in the linked worktree. */
  botsDir?: string
  liveFiles?: boolean
  computerGuard?: ComputerGuard
  sessionToken: string
  /** Default 47800. If it is taken, the next free port. 0 means any free port. */
  port?: number
  webRoot?: string
  /** To allow another origin during development, such as Vite. */
  extraOrigins?: string[]
  firstPaint?: Promise<void>
  localProviders?: import('../agents/local-provider.js').LocalProvider[]
  approveLocalProject?(path: string): Promise<boolean>
  log?: (line: string) => void
  /** Local port for external access only (default 47801, 0 for a free port). */
  externalPort?: number
  /** Explicit public origin of a development phone proxy. */
  externalProxyOrigin?: string
  /** Local port where the pitter command on other devices comes in (default 47803, 0 for a free port). */
  cliPort?: number
  /** How often to retry when that door could not be opened (default 30 seconds). */
  cliRetryMs?: number
  /** Local port where connected assistants come in (default 47804, 0 for a free port). */
  assistantPort?: number
  /** How often to retry when that door could not be opened (default 30 seconds). */
  assistantRetryMs?: number
  /** Folder of the command bundle to install on other devices. Without it, installing is not possible. */
  cliBundle?: string
  game?: Pick<import('../game/service.js').GameService, 'run'> & {
    remote?: import('@pitter/protocol').UnityStudioBridge
  }
  /** Runs the tailscale CLI. Defaults to this computer's CLI; null means none. */
  tailscale?: TailscaleExec | null
  /** Local port the Cloudflare tunnel service points to (default 47802, 0 for a free port). */
  cloudflarePort?: number
  /** Runs cloudflared (for tests). Defaults to this computer's cloudflared. */
  cloudflared?: Cloudflared
  /** fetch that gets the Access public keys (certs) (for tests). */
  accessFetch?: typeof fetch
  /** Length of one minute (ms) in the phone-size restore delay. e2e shortens it. */
  phoneMinuteMs?: number
  /** Path of the scrcpy-server jar. The bundled app (desktop) has no vendor folder, so it passes a path in its resources folder. */
  scrcpyJarPath?: string
  /** macOS notifications (shown by Electron main). */
  onAlert?: (a: DesktopAlert) => void
  /** When the number of agents working on this computer changes. Used to prevent sleep. */
  onLocalWork?: (working: number) => void
  /** System suspend and resume notifications from the desktop app. */
  sleepEvents?: SleepEvents
  /** Sleep prevention on this computer. When passed, phones can see and change it too. */
  awake?: Awake
  /** Language of the macOS notification text. Default en. */
  alertLang?: () => 'en' | 'ko'
  /** fetch that sends to push services (for tests). */
  pushFetch?: typeof fetch
  /** Request sent to APNs (replaced in tests). */
  pushApns?: Post
  /** Interval of the 80% usage check (ms). Default 5 minutes. */
  usagePollMs?: number
  /** What opens browser pages (Electron main). Without it the browser is unavailable. */
  browser?: BrowserHost
  /** Home folder to look in for other browsers to import from. Tests pass another place so real data is not read. */
  browsersHome?: string
  /** Pitter daemon file inside this app. If a connected daemon differs from it, an update is suggested. */
  daemonFile?: string
  /** Standalone Node for terminal holders and GPU commands when the server runs inside Electron. */
  daemonNode?: string
  /** Keychain that locks connection secrets. Without it, secrets are not saved. */
  secrets?: SecretBox
  /** Mail. Without the bundled cleaning thread the feature is off. The rest is for tests. */
  mail?: Pick<MailOptions, 'cleaner' | 'endpoints' | 'times'>
  /** Video engine (vengine) executable. Without it, video features are reported as unavailable. */
  videoEngine?: string
  /** Bundled 3D scene kit folder. Without it, scenes are reported as unable to open. */
  sceneKit?: string
  /** Knowledge folder and bundled files. Without them the knowledge feature stays off. */
  knowledge?: KnowledgeFiles
  /** Runs the video engine (for tests). */
  videoSpawn?: EngineSpawn
  /** Reads the desktop menus as text. Only the desktop app provides it. */
  menus?: CaptureMenus
  /** Reports the assembled routes (for tests) to compare with the command table. */
  onRoutes?: OnRoutes
}

/** Phone-size setting (design 6.4). By default it is restored 5 minutes after the phone leaves. */
export function phoneSettings(store: { getSetting<T>(k: string, f: T): T }) {
  return {
    keepPhoneSize: store.getSetting('keepPhoneSize', false),
    restoreMinutes: store.getSetting('restoreMinutes', 5),
  }
}
