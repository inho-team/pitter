import { currentEngine, ENGINES, isRetiredAgent, StoredEngine } from './engines.js'
import { AgentId } from './agent.js'
import { ColorFields, defaultTerminalColors } from './terminal-colors.js'
import { DEFAULT_PREFERENCES, PreferenceFields } from './preferences.js'
import { DEFAULT_SKIN, SKINS, storedSkin } from './skins.js'
import * as z from 'zod'

export const notificationLevels = ['minimal', 'summary', 'detail'] as const
export type NotificationLevel = (typeof notificationLevels)[number]
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
export const defaultQuiet = { from: '23:00', until: '08:00', days: [0, 1, 2, 3, 4, 5, 6] }
const Notify = z.object({
  level: z.enum(notificationLevels),
  failed: z.boolean(),
  needsYou: z.boolean(),
  workDone: z.boolean(),
  channelMessages: z.boolean().optional(),
  inbox: z.boolean(),
  pushPr: z.boolean(),
  prChecks: z.boolean(),
  prPassed: z.boolean(),
  bell: z.boolean(),
  dnd: z.boolean(),
  urgent: z.boolean().optional(),
  quiet: z
    .strictObject({
      from: clock,
      until: clock,
      days: z
        .array(z.int().min(0).max(6))
        .max(7)
        .refine((days) => new Set(days).size === days.length),
    })
    .optional(),
})
export const usageEngines = ENGINES
const threshold = z.number().int().min(1).max(100)
const Routing = z
  .strictObject({
    session: threshold,
    weekly: threshold,
    order: z
      .array(StoredEngine)
      .min(2)
      .max(4)
      .refine((v) => new Set(v).size === v.length && new Set(v.map(currentEngine)).size >= 2),
    consent: z.boolean(),
    notify: z.boolean(),
    model: z
      .strictObject({
        engine: StoredEngine,
        from: z.string().trim().min(1).max(120),
        to: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,119}$/),
      })
      .optional(),
  })
  .transform(({ session, weekly, order, consent, notify, model }) => ({
    session,
    weekly,
    order: [...new Set(order.map(currentEngine))],
    // An old routing choice does not authorize sending work to a different agent.
    consent: consent && !order.includes('gemini'),
    notify,
    ...(model && model.engine !== 'gemini' && { model: { ...model, engine: model.engine } }),
  }))
export type UsageRouting = z.infer<typeof Routing>
const Usage = z.object({
  routing: Routing.optional(),
  autoResume: z.boolean().optional(),
  alert80: z.boolean(),
  handoff: z.boolean(),
  stopAt50: z.boolean(),
})

export const defaultWordSeparator = ' ()[]{}\',"\x60'
const emulatorTarget = z
  .object({
    id: z.string().min(1).max(512),
    name: z.string().min(1).max(512),
    platform: z.enum(['ios', 'android']),
    avd: z.boolean(),
  })
  .strict()
export type EmulatorTarget = z.infer<typeof emulatorTarget>
const emulatorPreferences = z
  .object({
    enabled: z.boolean(),
    mode: z.enum(['last-used', 'ask', 'specific']),
    fixed: emulatorTarget.nullable(),
    recent: z.array(emulatorTarget.extend({ lastUsedAt: z.iso.datetime() })).max(20),
  })
  .partial()
  .strict()
export type EmulatorPreferences = z.infer<typeof emulatorPreferences>
const emulators = z.record(
  z
    .string()
    .min(1)
    .max(256)
    .refine((k) => !['constructor', 'prototype', '__proto__'].includes(k)),
  emulatorPreferences,
)
const menuIds = z.array(z.string().min(1).max(512)).max(128)
export const NewTabMenuLayout = z.strictObject({ order: menuIds, hidden: menuIds })
export type NewTabMenuLayout = z.infer<typeof NewTabMenuLayout>
const Fields = {
  ...ColorFields,
  ...PreferenceFields,
  chatSendShortcut: z.enum(['enter', 'mod-enter', 'shift-enter']),
  chatQueueFollowUps: z.boolean(),
  theme: z.enum(['dark', 'light', 'system']),
  leftSidebarAppearanceMode: z.enum(['default', 'tinted', 'match-terminal']),
  leftSidebarTintColor: z.string().regex(/^#[a-fA-F0-9]{6}$/),
  leftSidebarTintOpacity: z.number().min(0).max(0.35),
  ctrlTabOrderMode: z.enum(['mru', 'sequential']),
  showTitlebarAppName: z.boolean(),
  reduceVisualEffects: z.boolean(),
  showUsageInStatusBar: z.boolean(),
  checkAgentCliUpdates: z.boolean(),
  updateLinkedComputers: z.boolean(),
  terminalShortcutPolicy: z.enum(['pitter-first', 'terminal-first']),
  agentDefaultSurface: z.enum(['chat', 'terminal']),
  nativeChatProviders: z
    .record(
      AgentId.refine((id) => !['constructor', 'prototype'].includes(id)),
      z.boolean(),
    )
    .transform(({ gemini, ...providers }) => {
      if (gemini !== undefined) providers.antigravity ??= gemini
      return providers
    }),
  emulatorByHost: emulators,
  newTabMenuLayout: NewTabMenuLayout,
  startAgentLayout: NewTabMenuLayout.transform(({ order, hidden }) => ({
    order: order.filter((id) => !isRetiredAgent(id)),
    hidden: hidden.filter((id) => !isRetiredAgent(id)),
  })),
  appRailAutoHide: z.boolean(),
  skin: z.enum(SKINS),
  fileIconTheme: z.enum(['material', 'mono']),
  cursorStyle: z.enum(['block', 'bar', 'underline']),
  cursorBlink: z.boolean(),
  scrollback: z.number().int().min(1000).max(50000),
  terminalWordSeparator: z
    .string()
    .min(1)
    .max(256)
    .refine((s) => !/[\r\n\0]/.test(s)),
  terminalFont: z.enum(['system', 'jetbrains', 'd2coding', 'Menlo', 'Consolas', 'monospace']),
  terminalSize: z.number().int().min(8).max(32),
}

/** Pitter settings (saved on the server and shared by the local screen and the phone). The language is kept per device. */
// Default new fields only on full snapshots. PATCH must preserve omitted preferences.
const SnapshotNotify = Notify.extend({
  level: Notify.shape.level.default('summary'),
  failed: Notify.shape.failed.default(true),
  prChecks: Notify.shape.prChecks.default(true),
  prPassed: Notify.shape.prPassed.default(false),
})
export const PitterSettings = z.object({
  ...Fields,
  startAgentLayout: Fields.startAgentLayout.default(() => ({ order: [], hidden: [] })),
  fileIconTheme: Fields.fileIconTheme.default('material'),
  updateLinkedComputers: Fields.updateLinkedComputers.default(false),
  showUsageInStatusBar: Fields.showUsageInStatusBar.default(false),
  notify: SnapshotNotify,
  usage: Usage,
})
export type PitterSettings = z.infer<typeof PitterSettings>

export const DEFAULT_SETTINGS: PitterSettings = {
  ...defaultTerminalColors,
  ...DEFAULT_PREFERENCES,
  chatSendShortcut: 'enter',
  chatQueueFollowUps: true,
  theme: 'dark',
  leftSidebarAppearanceMode: 'default',
  leftSidebarTintColor: '#18181b',
  leftSidebarTintOpacity: 0.08,
  ctrlTabOrderMode: 'mru',
  showTitlebarAppName: true,
  reduceVisualEffects: false,
  showUsageInStatusBar: false,
  checkAgentCliUpdates: true,
  updateLinkedComputers: false,
  terminalShortcutPolicy: 'pitter-first',
  agentDefaultSurface: 'chat',
  nativeChatProviders: {},
  emulatorByHost: {},
  newTabMenuLayout: { order: [], hidden: [] },
  startAgentLayout: { order: [], hidden: [] },
  appRailAutoHide: false,
  skin: DEFAULT_SKIN,
  fileIconTheme: 'material',
  terminalFont: 'system',
  terminalSize: 14,
  cursorStyle: 'block',
  cursorBlink: true,
  terminalWordSeparator: defaultWordSeparator,
  scrollback: 5000,
  notify: {
    level: 'summary',
    failed: true,
    needsYou: true,
    workDone: true,
    inbox: true,
    pushPr: false,
    prChecks: true,
    prPassed: false,
    bell: false,
    dnd: false,
  },
  usage: { alert80: true, handoff: true, stopAt50: false },
}

/** Changes part of the settings. Groups (notify, usage) can be sent partially too. */
export const SettingsPatch = z
  .object({ ...Fields, notify: Notify.partial().strict(), usage: Usage.partial().strict() })
  .partial()
  .strict()
export type SettingsPatch = z.infer<typeof SettingsPatch>

/** Merges a stored value (possibly in an old format) or a PATCH into base. Wrong or unknown values are dropped. */
export function mergeSettings(base: PitterSettings, input: unknown): PitterSettings {
  if (!input || typeof input !== 'object') return base
  const src = { ...(input as Record<string, unknown>) }
  if (!('nativeChatPromptSuggestions' in src)) src.nativeChatPromptSuggestions = src.promptSuggestions
  if (!('nativeChatMarkNewMessages' in src)) src.nativeChatMarkNewMessages = src.markNewMessages
  const next = { ...base }
  for (const [key, schema] of Object.entries(Fields)) {
    if (key === 'emulatorByHost') {
      const updates = emulators.safeParse(src[key])
      if (updates.success) {
        next.emulatorByHost = { ...base.emulatorByHost }
        for (const [id, fields] of Object.entries(updates.data))
          next.emulatorByHost[id] = { ...base.emulatorByHost[id], ...fields }
      }
      continue
    }
    const result = schema.safeParse(src[key])
    if (result.success) Object.assign(next, { [key]: result.data })
  }
  return {
    ...next,
    notify: mergeGroup(base.notify, src.notify, Notify.shape),
    usage: mergeGroup(base.usage, src.usage, Usage.shape),
  }
}

function mergeGroup<T extends object>(base: T, value: unknown, shape: Record<string, z.ZodType>) {
  const next = { ...base }
  if (value && typeof value === 'object')
    for (const [k, schema] of Object.entries(shape)) {
      const field = Object.getOwnPropertyDescriptor(value, k)
      if (!field) continue
      const parsed = schema.safeParse(field.value)
      if (parsed.success && parsed.data !== undefined) Object.assign(next, { [k]: parsed.data })
    }
  return next
}

/** Reads the saved settings. Old formats are merged with the defaults, and an accent color chosen separately from the skin is dropped. */
export function readStoredSettings(stored: unknown): PitterSettings {
  if (!stored || typeof stored !== 'object') return DEFAULT_SETTINGS
  return mergeSettings(DEFAULT_SETTINGS, { ...stored, skin: storedSkin('skin' in stored ? stored.skin : undefined) })
}

const usageLimits = ['handoff', 'stopAt50', 'routing'] as const

/** The saved limits on AI work that cannot be read, as they were saved. mergeSettings shows a default in their place, which can be looser than the user's choice. */
export function unreadableLimits(stored: unknown): Partial<Record<(typeof usageLimits)[number], unknown>> {
  if (stored === null || stored === undefined) return {}
  const saved = Object.fromEntries(typeof stored === 'object' ? Object.entries(stored) : []) as { usage?: unknown }
  if (!Array.isArray(stored) && typeof stored === 'object' && saved.usage === undefined) return {}
  const { usage } = saved
  if (!usage || typeof usage !== 'object' || Array.isArray(usage))
    return { handoff: null, stopAt50: null, routing: null }
  const fields = new Map<string, unknown>(Object.entries(usage))
  return Object.fromEntries(
    usageLimits.flatMap((k) => {
      const value = fields.get(k)
      return value === undefined || Usage.shape[k].safeParse(value).success ? [] : [[k, value]]
    }),
  )
}
export const changesLimits = (patch: SettingsPatch) => usageLimits.some((k) => patch.usage?.[k] !== undefined)

/** One window of engine usage. resetText is human-readable text made by orca (for example `Thu 8:00 AM`). */
export type UsageWindow = {
  kind: 'session' | 'weekly' | 'monthly'
  usedPercent: number
  resetsAt?: number
  forecastAt?: number
  resetText?: string
}

/** Usage of the engines logged in on one device. Personal information such as the account email is not carried. */
export type EngineUsage = {
  engine: (typeof usageEngines)[number]
  status: 'ok' | 'unavailable' | 'error'
  plan?: string
  error?: string
  windows: UsageWindow[]
  updatedAt?: number
}

export type UsageCost = { usd: number | null; partial: boolean; inferred: boolean }
export type UsageSpend = {
  provider: string
  today: UsageCost
  week: UsageCost
  month: UsageCost
  recent: { label: string; at: string; tokens: number; cost: UsageCost }[]
}
export type HostUsage = { hostId: string; engines: EngineUsage[]; spend?: UsageSpend[] }

export function totalUsageCost(costs: UsageCost[]): UsageCost {
  const known = costs.flatMap((c) => (c.usd === null ? [] : [c.usd]))
  return {
    usd: known.length ? known.reduce((a, b) => a + b, 0) : null,
    partial: known.length !== costs.length || costs.some((c) => c.partial),
    inferred: costs.some((c) => c.inferred),
  }
}

export function dashboardEngines(engines: EngineUsage[]): EngineUsage[] {
  return usageEngines.map(
    (engine) => engines.find((e) => e.engine === engine) ?? { engine, status: 'unavailable', windows: [] },
  )
}
