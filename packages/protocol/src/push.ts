import { koreanText } from './i18n/index.js'
import * as z from 'zod'
import type { BrowserAsk } from './browser.js'
import type { ComputerAsk } from './computer.js'
import type { ReminderKind } from './assistant-personal.js'
import { defaultQuiet, type NotificationLevel, type PitterSettings, type UsageWindow } from './settings.js'

const B64URL = /^[A-Za-z0-9_-]+={0,2}$/

/** Push subscription sent by the phone (PushSubscription.toJSON() and the device language). */
export const PushSubscribeInput = z
  .object({
    endpoint: z
      .string()
      .max(2048)
      .url()
      .refine((u) => u.startsWith('https://'), 'Only https addresses are accepted'),
    keys: z.object({ p256dh: z.string().max(200).regex(B64URL), auth: z.string().max(100).regex(B64URL) }).strict(),
    lang: z.enum(['en', 'ko']),
  })
  .strict()
export type PushSubscribeInput = z.infer<typeof PushSubscribeInput>

/** Push status of this device. publicKey is the VAPID public key (base64url). */
export type PushStatus = { publicKey: string; subscribed: boolean }

/** Registration sent by the phone app. token is the address that APNs or FCM gave to the app on that phone. */
export const AppPushInput = z.discriminatedUnion('platform', [
  z
    .object({
      platform: z.literal('ios'),
      token: z
        .string()
        .max(400)
        .regex(/^[0-9a-fA-F]{64,}$/),
      lang: z.enum(['en', 'ko']),
      /** The Apple server this install's token belongs to. Left out when the app cannot tell. */
      environment: z.enum(['production', 'sandbox']).optional(),
    })
    .strict(),
  z
    .object({
      platform: z.literal('android'),
      token: z
        .string()
        .max(4096)
        .regex(/^[\w:.-]{20,}$/),
      lang: z.enum(['en', 'ko']),
    })
    .strict(),
])
export type AppPushInput = z.infer<typeof AppPushInput>

/** Notification status of this phone app. ready is whether this computer has the key for sending to that phone. */
export type AppPushStatus = { subscribed: boolean; ready: { ios: boolean; android: boolean } }

export type AlertKind =
  | 'approval'
  | 'needsYou'
  | 'workDone'
  | 'failed'
  | 'inbox'
  | 'prChecks'
  | 'prPassed'
  | 'pushPr'
  | 'bell'
  | 'alert80'
  | 'phone'
  | 'test'

export type BriefingCounts = { pitter: number; calendar?: number; mail?: { accounts: number; unread: number } }

function briefingText(lang: 'ko' | 'en', { pitter, calendar, mail }: BriefingCounts): Text {
  const parts = [lang === 'ko' ? `오늘 일정 Pitter ${pitter}개` : `Today · Pitter ${pitter}`]
  if (calendar !== undefined) parts.push(`Google Calendar ${calendar}`)
  if (mail)
    parts.push(
      lang === 'ko'
        ? `안 읽은 메일 ${mail.unread}개(계정 ${mail.accounts}개)`
        : `Unread mail ${mail.unread} (${mail.accounts} accounts)`,
    )
  return { title: lang === 'ko' ? '오늘의 브리핑' : 'Daily briefing', body: parts.join(' · ') }
}

export type AlertTarget = Pick<
  Alert,
  'session' | 'approvalId' | 'run' | 'space' | 'terminal' | 'assistant' | 'checksTarget'
> & { usage?: true }

/** Copy only opaque coordinates, even when a caller supplies a full session summary. */
export function alertTarget(a: Alert): AlertTarget {
  if (a.kind === 'approval') return a.approvalId ? { approvalId: a.approvalId } : {}
  if (a.kind === 'phone' && a.assistant) return { assistant: a.assistant }
  if (a.kind === 'alert80') return { usage: true }
  const session = a.session ?? a.chat
  const terminal = a.terminal
  return {
    ...(a.checksTarget ? { checksTarget: a.checksTarget } : {}),
    ...(a.space ? { space: a.space } : {}),
    ...(a.run ? { run: a.run } : {}),
    ...(session ? { session: { hostId: session.hostId, sessionId: session.sessionId } } : {}),
    ...(terminal ? { terminal: { hostId: terminal.hostId, terminalId: terminal.terminalId } } : {}),
  }
}

/** The only text that can reach a lock screen. The server masks every string before it is shown. */
export type AlertContext = {
  project?: string
  branch?: string
  agent?: string
  summary?: string
  title?: string
  /** Title of the workflow step. */
  step?: string
  /** failing holds the first names. failed and total count the checks that were not skipped. */
  pr?: { number: number; failing: string[]; failed: number; total: number }
  /** The site or app that the agent wants to use. */
  site?: string
  app?: string
  terminal?: string
  usage?: { host: string; engine: string; window: UsageWindow['kind']; percent: number; resetsAt?: number }
}

/** One notification. Notifications with the same tag collapse into one on the phone. */
export type Alert = {
  kind: AlertKind
  context?: AlertContext
  worktreeId?: string
  askId?: string
  revision?: number
  turnId?: string
  level?: NotificationLevel
  /** v1 desktop clients receive failures as a generic phone notice. */
  workflowFailed?: true
  approvalId?: string
  quick?: boolean
  briefing?: BriefingCounts
  assistant?: ReminderKind
  name?: string
  detail?: string
  tag: string
  checksTarget?: string
  /** The browser space that needs an answer. Tapping opens that space. */
  space?: string
  terminal?: { hostId: string; terminalId: string }
  /** The chat that asked to control an app. Tapping opens that chat. */
  chat?: { hostId: string; sessionId: string }
  /** The app control request to answer. Phones open that request. */
  computerAskId?: string
  /** Name of the Bot doing this work. name may also be a conversation title. */
  bot?: string
  /** The conversation that is waiting or finished. */
  session?: { hostId: string; sessionId: string }
  /** The workflow run waiting for an answer. */
  run?: string
  /** The requested thing. detail is the reason for handoff, the site for login and permission, and the app and device for use and front. */
  ask?: BrowserAsk['kind'] | ComputerAsk['kind']
}

// Overnight windows belong to the weekday on which they start.
export function quietTime({ from, until, days }: typeof defaultQuiet, date: Date) {
  const time = date.toTimeString().slice(0, 5)
  const overnight = from > until
  const weekday = overnight && time < until ? (date.getDay() + 6) % 7 : date.getDay()
  return days.includes(weekday) && (overnight ? time >= from || time < until : time >= from && time < until)
}

/** Whether the settings allow this notification. Phone alert nodes and tests are independent of the item settings. */
export function alertAllowed(s: PitterSettings, kind: AlertKind, date: Date): boolean {
  if (kind === 'test') return true
  if (kind === 'approval') return s.notify.needsYou
  if (s.notify.dnd && quietTime(s.notify.quiet ?? defaultQuiet, date) && !(s.notify.urgent && kind === 'needsYou'))
    return false
  switch (kind) {
    case 'needsYou':
    case 'failed':
    case 'workDone':
    case 'inbox':
    case 'prChecks':
    case 'prPassed':
    case 'pushPr':
    case 'bell':
      return s.notify[kind]
    case 'alert80':
      return s.usage.alert80
    case 'phone':
      return true
  }
}

type Text = { title: string; body: string }
const ASK: Record<'en' | 'ko', Partial<Record<NonNullable<Alert['ask']>, (detail: string) => string>>> = {
  en: {
    login: (d) => `Wants to use your ${d} sign-in.`,
    permission: (d) => `${d} is asking for a browser permission.`,
    use: (d) => `Wants to control ${d}.`,
    front: (d) => `Wants to bring ${d} to the front for a moment.`,
  },
  ko: {
    login: (d) => `${d} 로그인을 쓰고 싶어 해요.`,
    permission: (d) => `${d}에서 브라우저 권한을 요청했어요.`,
    use: (d) => `${d} 앱을 조작하고 싶어 해요.`,
    front: (d) => `${d} 창을 잠깐 앞으로 가져오고 싶어 해요.`,
  },
}
type AppText = Record<AlertKind, { title: (who: string) => string; body: string }>
const APP_TEXT: Record<'en' | 'ko', AppText> = {
  en: {
    failed: { title: () => '⚠️ Failed', body: 'Open Pitter to review the workflow.' },
    approval: { title: () => 'Approval requested', body: 'Unlock to review.' },
    needsYou: { title: (w) => `${w || 'An agent'} needs you`, body: 'Open Pitter to answer.' },
    workDone: { title: (w) => `${w || 'An agent'} finished`, body: 'Open Pitter to see the result.' },
    inbox: { title: () => 'Approval needed', body: 'A workflow is waiting for you.' },
    pushPr: { title: () => 'Workflow pushed', body: 'A push or PR step finished.' },
    prChecks: { title: () => 'PR checks failed', body: 'Open Pitter to view checks.' },
    prPassed: { title: () => 'PR checks passed', body: 'Open Pitter to view checks.' },
    bell: { title: () => 'Terminal bell', body: 'A terminal wants your attention.' },
    alert80: { title: () => 'Usage at 80%', body: 'A limit is almost used up.' },
    phone: { title: () => 'Workflow alert', body: 'Open Pitter to read it.' },
    test: { title: () => 'Pitter', body: 'Notifications are working.' },
  },
  ko: {
    failed: { title: () => '⚠️ 실패', body: 'Pitter를 열어 워크플로를 확인해 주세요.' },
    approval: { title: () => '승인 요청이 한 건 있습니다.', body: '잠금을 해제하고 검토해 주세요.' },
    needsYou: {
      title: (w) => (w ? `${w} 님이 기다려요` : '에이전트가 기다려요'),
      body: 'Pitter를 열어 답해 주세요.',
    },
    workDone: {
      title: (w) => (w ? `${w} 님이 일을 마쳤어요` : '에이전트가 일을 마쳤어요'),
      body: 'Pitter를 열어 결과를 보세요.',
    },
    inbox: { title: () => '승인이 필요해요', body: '워크플로가 기다리고 있어요.' },
    pushPr: { title: () => '워크플로가 올렸어요', body: 'push 또는 PR 단계가 끝났어요.' },
    prChecks: { title: () => 'PR 검사가 실패했어요', body: 'Pitter에서 검사 결과를 확인하세요.' },
    prPassed: { title: () => 'PR 검사를 통과했어요', body: 'Pitter에서 검사 결과를 확인하세요.' },
    bell: { title: () => '터미널 벨이 울렸어요', body: '터미널을 확인해 주세요.' },
    alert80: { title: () => '사용량 80%', body: '한도에 거의 닿았어요.' },
    phone: { title: () => '워크플로 알림', body: 'Pitter를 열어 확인해 주세요.' },
    test: { title: () => 'Pitter', body: '알림이 잘 와요.' },
  },
}
export const notificationChannels = [
  'default',
  'needsYou',
  'workDone',
  'failed',
  'approval',
  'pr',
  'workflow',
  'usage',
  'bell',
] as const
export type NotificationChannel = (typeof notificationChannels)[number]
const CHANNEL: Record<AlertKind, NotificationChannel> = {
  approval: 'approval',
  needsYou: 'needsYou',
  workDone: 'workDone',
  failed: 'failed',
  inbox: 'workflow',
  pushPr: 'workflow',
  prChecks: 'pr',
  prPassed: 'pr',
  bell: 'bell',
  alert80: 'usage',
  phone: 'default',
  test: 'default',
}
export const notificationChannel = (kind: AlertKind) => CHANNEL[kind]

type Labeled = Exclude<AlertKind, 'approval' | 'alert80' | 'phone' | 'test'>
const labels: Record<'en' | 'ko', Record<Labeled, string>> = {
  en: {
    needsYou: '❓ Needs answer',
    workDone: 'Done',
    failed: '⚠️ Failed',
    inbox: '❓ Approval needed',
    pushPr: '⬆️ Pushed',
    prChecks: '❌ PR checks failed',
    prPassed: '✅ PR checks passed',
    bell: '🔔 Terminal bell',
  },
  ko: {
    needsYou: '❓ 답변 대기',
    workDone: '완료',
    failed: '⚠️ 실패',
    inbox: '❓ 승인이 필요해요',
    pushPr: '⬆️ 올렸어요',
    prChecks: '❌ PR 검사 실패',
    prPassed: '✅ PR 검사 통과',
    bell: '🔔 터미널 벨',
  },
}

export function clipNotification(value: string, limit: number) {
  if (value.length <= limit) return value
  const parts: string[] = []
  for (const { segment } of new Intl.Segmenter().segment(value)) {
    if (parts.length === limit) return parts.slice(0, -1).join('') + '…'
    parts.push(segment)
  }
  return value
}

// Only counts and clock times can cross the lock screen. A workflow's free-form phone text stays in Pitter.
export function reminderDetail(a: Alert, level: NotificationLevel) {
  if (level === 'minimal' || a.kind !== 'phone' || !a.assistant || !a.detail) return
  const pattern = a.assistant === 'upcoming' ? /^(?:[01]\d|2[0-3]):[0-5]\d$/ : /^\d{1,9}$/
  return pattern.test(a.detail) ? a.detail : undefined
}

function reminder(lang: 'en' | 'ko', a: Alert, level: NotificationLevel): Text {
  const value = reminderDetail(a, level)
  const kind = a.assistant
  const digest = kind === 'digest'
  if (kind && !digest && kind !== 'upcoming') {
    const labels =
      lang === 'ko'
        ? {
            staleAsk: '답변이나 승인을 기다리는 요청',
            stalledWork: '진행이 멈춘 작업',
            idleTicket: '담당자가 없는 티켓',
          }
        : {
            staleAsk: 'Unanswered questions or approvals',
            stalledWork: 'Stalled sessions',
            idleTicket: 'Unassigned tickets',
          }
    const label = labels[kind]
    return {
      title: lang === 'ko' ? '비서 알림' : 'Assistant reminder',
      body: !value ? label : lang === 'ko' ? `${label}이 ${value}건 있어요.` : `${label}: ${value}`,
    }
  }
  if (digest && a.briefing && value)
    return lang === 'ko'
      ? { title: '오늘의 브리핑', body: `오늘 Pitter 일정은 ${value}개예요.` }
      : { title: 'Daily briefing', body: `Pitter events today: ${value}` }
  if (lang === 'ko')
    return {
      title: '비서 알림',
      body: !value
        ? 'Pitter에서 일정을 확인해 주세요.'
        : digest
          ? `오늘 남은 일정은 ${value}개예요.`
          : `${value}에 일정이 시작돼요.`,
    }
  return {
    title: 'Assistant reminder',
    body: !value
      ? 'Open Pitter to check your schedule.'
      : digest
        ? `Events remaining today: ${value}`
        : `An event starts at ${value}.`,
  }
}

const WINDOW = {
  en: { session: 'session', weekly: 'weekly', monthly: 'monthly' },
  ko: { session: '세션', weekly: '주간', monthly: '월간' },
}

function usageText(lang: 'en' | 'ko', u: NonNullable<AlertContext['usage']>, fallback: string): Text {
  const what = ` · ${u.engine} ${WINDOW[lang][u.window]} ${u.percent}%`
  const reset =
    u.resetsAt &&
    new Date(u.resetsAt).toLocaleString(lang, {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
  return {
    title: clipNotification(u.host, 120 - what.length) + what,
    body: !reset ? fallback : lang === 'ko' ? `${reset}에 초기화돼요.` : `Resets ${reset}.`,
  }
}

function checksText(lang: 'en' | 'ko', { failing, failed, total }: NonNullable<AlertContext['pr']>) {
  const ko = lang === 'ko'
  if (!failed) return ko ? `검사 ${total}개 통과` : `${total} passed`
  const more = failed - failing.length
  const rest = failing.length && more > 0 ? (ko ? ` 외 ${more}개` : ` +${more} more`) : ''
  const count = ko ? `${total}개 중 ${failed}개 실패` : `${failed} of ${total} failed`
  return [failing.join(', ') + rest, count].filter(Boolean).join(' · ')
}

/** The body for kinds that say more than a preview line. */
function contextBody(lang: 'en' | 'ko', a: Alert, c: AlertContext, bot: string) {
  if (a.kind === 'prChecks' || a.kind === 'prPassed') return c.pr && checksText(lang, c.pr)
  if (a.kind === 'bell') return c.terminal
  if (a.kind === 'pushPr') return c.step
  if (a.kind === 'workDone') return c.step && (lang === 'ko' ? `${c.step} 단계가 끝났어요.` : `${c.step} finished.`)
  const target = c.site || c.app
  const ask = target && a.ask && ASK[lang][a.ask]?.(target)
  return ask && [bot, ask].filter(Boolean).join(' · ')
}

function place({ project, branch, pr, site, app, title }: AlertContext) {
  const work = [branch, pr && '#' + pr.number].filter(Boolean).join(' ')
  return [project, work].filter(Boolean).join(' · ') || site || app || title?.split('\n')[0]
}

const isLabeled = (kind: AlertKind): kind is Labeled => kind in labels.en

/** The server supplies sanitized context only. Never interpolate raw name, detail or approval data. */
export function appAlertText(lang: 'en' | 'ko', a: Alert, level: NotificationLevel = a.level ?? 'summary'): Text {
  if (a.kind === 'phone' && a.assistant) return reminder(lang, a, level)
  const { title, body } = APP_TEXT[lang][a.kind]
  const bot = clipNotification(a.bot ?? '', 60)
  const fallback = { title: title(bot), body }
  const c = a.context
  if (level === 'minimal' || !c) return fallback
  if (a.kind === 'alert80' && c.usage) return usageText(lang, c.usage, body)
  if (!isLabeled(a.kind)) return fallback
  const where = place(c) || bot
  const label = labels[lang][a.kind]
  const preview = c.summary
    ?.split('\n')
    .slice(0, level === 'detail' ? 3 : 1)
    .join('\n')
  const text = contextBody(lang, a, c, bot) || [c.agent || c.step, preview || body].filter(Boolean).join(' · ')
  return {
    title: where ? '[' + clipNotification(where, 116 - label.length) + '] ' + label : fallback.title,
    body: clipNotification(text, level === 'detail' ? 300 : 200),
  }
}

/** Title and body of a notification (in the device language). */
export function alertText(lang: 'en' | 'ko', a: Alert): Text {
  if (a.workflowFailed) return appAlertText(lang, { ...a, kind: 'failed' })
  if (a.context || a.level === 'minimal') return appAlertText(lang, a)
  if (a.kind === 'phone' && a.assistant === 'digest' && a.briefing) return briefingText(lang, a.briefing)
  const text = APP_TEXT[lang][a.kind]
  if (a.kind === 'phone' && !a.assistant)
    return {
      title: a.name || 'Pitter',
      body: (a.detail && (lang === 'ko' ? koreanText(a.detail) : a.detail)) || text.title(''),
    }
  if (a.kind === 'needsYou')
    return {
      title: text.title(a.name ?? ''),
      body: (a.ask && ASK[lang][a.ask]?.(a.detail ?? '')) || a.detail || text.body,
    }
  return appAlertText(lang, a)
}

/** Opaque coordinates only. Resolve labels from the screen's current authorized state. */
export type ActivityEvent = {
  kind: AlertKind | 'approved' | 'denied' | 'answered' | 'responded' | 'done' | 'canceled'
  at: number
  hostId?: string
  sessionId?: string
  terminalId?: string
  worktreeId?: string
  runId?: string
  approvalId?: string
  space?: string
  assistant?: true
}

export const ACTIVITY_LIMIT = 100
export const ACTIVITY_TTL = 30 * 24 * 60 * 60 * 1000
