import * as z from 'zod'

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
export const triggerKinds = ['staleAsk', 'stalledWork', 'idleTicket'] as const
export type TriggerKind = (typeof triggerKinds)[number]
const trigger = z.strictObject({
  enabled: z.boolean(),
  minutes: z.int().min(1).max(43200),
  cooldown: z.int().min(1).max(43200),
  limit: z.int().min(1).max(10),
})
const initial = (minutes: number, cooldown: number) => ({ enabled: false, minutes, cooldown, limit: 1 })
export const defaultTriggers = {
  staleAsk: initial(15, 120),
  stalledWork: initial(30, 120),
  idleTicket: initial(1440, 1440),
}
export type ReminderKind = TriggerKind | 'digest' | 'upcoming'
const rules = z.strictObject({
  triggers: z.record(z.enum(triggerKinds), trigger).optional(),
  enabled: z.boolean(),
  upcoming: z.boolean(),
  digest: z.boolean(),
  at: time,
  evening: z.boolean().optional(),
  eveningAt: time.optional(),
  from: time,
  until: time,
  limit: z.number().int().min(1).max(10),
})
export type AssistantRules = z.infer<typeof rules>
export const defaultRules: AssistantRules = {
  triggers: defaultTriggers,
  enabled: false,
  upcoming: false,
  digest: false,
  at: '08:00',
  evening: false,
  eveningAt: '20:00',
  from: '22:00',
  until: '08:00',
  limit: 3,
}
const text = z
  .string()
  .trim()
  .min(1)
  .max(400)
  .regex(/^[^\r\n\u2028\u2029]+$/)
const expiry = z.number().int().min(0).max(8640000000000000)
const id = z.string().uuid()
const item = z.strictObject({ id, text })
export const PersonalChange = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('remember'), text }),
  z.strictObject({ op: z.literal('forget'), text }),
  z.strictObject({
    op: z.literal('save'),
    id: id.optional(),
    text,
    private: z.boolean(),
    expiresAt: expiry.nullable().optional(),
  }),
  z.strictObject({ op: z.literal('merge'), first: item, second: item }),
  z.strictObject({ op: z.literal('delete'), id }),
  z.strictObject({ op: z.literal('deleteSummary'), id }),
  z.strictObject({ op: z.literal('rules'), rules }),
  z.strictObject({
    op: z.literal('snooze'),
    target: z.union([z.enum(['upcoming', 'digest', ...triggerKinds]), z.string().regex(/^event:[a-zA-Z0-9-]{1,128}$/)]),
    duration: z.enum(['hour', 'today', 'week', 'off']),
  }),
  z.strictObject({ op: z.literal('pause'), paused: z.boolean() }),
])
export type PersonalChange = z.infer<typeof PersonalChange>
export type MemoryFact = {
  id: string
  text: string
  source: 'chat' | 'settings'
  at: number
  private: boolean
  confidence: 1
  confirmed?: boolean
  originSession?: { hostId: string; sessionId: string; at: number }
  lastUsedAt?: number
  usedCount?: number
  expiresAt?: number
}
export const ApprovedSummary = z.strictObject({ hostId: z.string().min(1), sessionId: z.string().min(1), text })
export type ApprovedSummary = z.infer<typeof ApprovedSummary>
export type ConversationSummary = ApprovedSummary & { id: string; at: number }
export type PersonalState = {
  snoozes?: Record<string, number>
  summaries?: ConversationSummary[]
  facts: MemoryFact[]
  rules: AssistantRules
  paused: boolean
  zone: string
}

export function memoryCommand(raw: string) {
  const input = raw.trim()
  const match = /^(remember|forget|기억해|까먹어)(?=[\s:：])/i.exec(input)
  if (!match) return
  const rest = input.slice(match[0].length).trimStart()
  const text = /^[:：]/.test(rest) ? rest.slice(1).trimStart() : rest
  if (!text || /[\r\n\u2028\u2029]/.test(text)) return
  return {
    op: /^(remember|기억해)$/i.test(match[1]!) ? ('remember' as const) : ('forget' as const),
    text,
  }
}

export function sensitiveMemory(value: string) {
  return /password|passcode|secret|credential|token|api[ _-]?key|private[ _-]?key|bearer|비밀|암호|인증|토큰|계좌|주민|여권|카드번호|전화번호|주소|진단|질환|병력|ssn|medical|diagnos|address|passport|@|https?:|(?:\d[ -]?){7}|[a-z0-9_-]{24,}/i.test(
    value,
  )
}

/** Only explicit edits can create facts. The caller supplies the server clock and identity. */
export function editFacts(
  facts: MemoryFact[],
  change: Exclude<PersonalChange, { op: 'rules' | 'pause' | 'snooze' | 'deleteSummary' }>,
  now: number,
  newId: () => string,
  origin?: { hostId: string; sessionId: string },
) {
  if (change.op === 'merge') return mergeFacts(facts, change)
  if (change.op === 'delete' || change.op === 'forget') {
    const next = facts.filter((f) => (change.op === 'delete' ? f.id !== change.id : f.text !== change.text))
    return next.length === facts.length ? undefined : next
  }
  const old = change.op === 'save' ? change.id : undefined
  const prior = facts.find((f) => f.id === old)
  if (old && !prior) return
  if (facts.some((f) => f.text === change.text && f.id !== old)) return
  if (!old && facts.length >= 200) return
  const fact: MemoryFact = {
    ...prior,
    id: old ?? newId(),
    text: change.text,
    source: change.op === 'save' ? 'settings' : 'chat',
    at: prior?.at ?? now,
    confirmed: change.op === 'save',
    ...(change.op === 'remember' && origin
      ? { originSession: { hostId: origin.hostId, sessionId: origin.sessionId, at: now } }
      : {}),
    confidence: 1,
    private: (change.op === 'save' && change.private) || sensitiveMemory(change.text),
  }
  if (change.op === 'save') updateExpiry(fact, change.expiresAt)
  return [fact, ...facts.filter((f) => f.id !== old)]
}

export function snoozeExpiry(now: number, duration: 'hour' | 'today' | 'week' | 'always') {
  if (duration === 'always') return Number.MAX_SAFE_INTEGER
  if (duration === 'hour') return now + 3600000
  const end = new Date(now)
  end.setDate(end.getDate() + (duration === 'today' ? 1 : 7 - ((end.getDay() + 6) % 7)))
  return end.setHours(0, 0, 0, 0)
}

function updateExpiry(fact: MemoryFact, expiry: number | null | undefined) {
  if (expiry === null) delete fact.expiresAt
  else if (expiry !== undefined) fact.expiresAt = expiry
}

export function memoryWords(text: string) {
  return new Set(
    (
      text
        .normalize('NFKC')
        .toLowerCase()
        .match(/[\p{L}\p{N}]+/gu) ?? []
    )
      .map((w) => w.replace(/(에서|으로|에게|이랑|은|는|이|가|을|를|의|에|와|과|로)$/, ''))
      .filter(
        (w) =>
          w.length > 1 &&
          !/^(the|and|can|you|what|this|that|for|are|how|with|my|is|to|of|in|me|do|it|알려줘|해주세요|해줘|무엇|어떻게)$/.test(
            w,
          ),
      ),
  )
}

function combined(a: MemoryFact, b: MemoryFact) {
  return a.text === b.text ? a.text : a.text + ' · ' + b.text
}

function mergeFacts(facts: MemoryFact[], change: Extract<PersonalChange, { op: 'merge' }>) {
  const find = (item: { id: string; text: string }) => facts.find((f) => f.id === item.id && f.text === item.text)
  const a = find(change.first),
    b = find(change.second)
  if (!a || !b || a === b) return
  const text = combined(a, b)
  const rest = facts.filter((f) => f !== a && f !== b)
  if (text.length > 400 || rest.some((f) => f.text === text)) return
  const merged: MemoryFact = {
    ...a,
    text,
    source: 'settings',
    confirmed: true,
    private: a.private || b.private || sensitiveMemory(text),
    usedCount: (a.usedCount ?? 0) + (b.usedCount ?? 0),
  }
  if (b.lastUsedAt !== undefined) merged.lastUsedAt = Math.max(a.lastUsedAt ?? 0, b.lastUsedAt)
  if (b.expiresAt !== undefined) merged.expiresAt = Math.min(a.expiresAt ?? Infinity, b.expiresAt)
  return [merged, ...rest]
}

export function cleanupCandidates(facts: MemoryFact[]) {
  const ordered = [...facts].sort((a, b) => (a.lastUsedAt ?? 0) - (b.lastUsedAt ?? 0) || a.at - b.at)
  const tokens = ordered.map((f) => memoryWords(f.text))
  const pairs = []
  for (const [i, a] of ordered.entries()) {
    const terms = tokens[i]!
    const j = tokens.findIndex(
      (other, k) =>
        k > i &&
        (a.text === ordered[k]!.text ||
          (terms.size > 0 &&
            [...terms].filter((w) => other.has(w)).length >= 0.6 * Math.max(terms.size, other.size))) &&
        combined(a, ordered[k]!).length <= 400,
    )
    if (j >= 0) pairs.push({ a, b: ordered[j]!, text: combined(a, ordered[j]!) })
    if (pairs.length === 5) break
  }
  return { ordered, pairs }
}
