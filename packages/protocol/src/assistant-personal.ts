import * as z from 'zod'

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
const rules = z.strictObject({
  enabled: z.boolean(),
  upcoming: z.boolean(),
  digest: z.boolean(),
  at: time,
  from: time,
  until: time,
  limit: z.number().int().min(1).max(10),
})
export type AssistantRules = z.infer<typeof rules>
export const defaultRules: AssistantRules = {
  enabled: false,
  upcoming: false,
  digest: false,
  at: '08:00',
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
const id = z.string().uuid()
export const PersonalChange = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('remember'), text }),
  z.strictObject({ op: z.literal('forget'), text }),
  z.strictObject({ op: z.literal('save'), id: id.optional(), text, private: z.boolean() }),
  z.strictObject({ op: z.literal('delete'), id }),
  z.strictObject({ op: z.literal('rules'), rules }),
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
}
export type PersonalState = { facts: MemoryFact[]; rules: AssistantRules; paused: boolean; zone: string }

export function memoryCommand(raw: string) {
  const match = /^(remember|forget|기억해|까먹어)(?:\s*[:：]\s*|\s+)(.+)$/i.exec(raw.trim())
  if (!match) return
  return {
    op: /^(remember|기억해)$/i.test(match[1]!) ? ('remember' as const) : ('forget' as const),
    text: match[2]!.trim(),
  }
}

function sensitive(value: string) {
  return /password|passcode|secret|credential|token|api[ _-]?key|private[ _-]?key|bearer|비밀|암호|인증|토큰|계좌|주민|여권|카드번호|전화번호|주소|진단|질환|병력|ssn|medical|diagnos|address|passport|@|https?:|(?:\d[ -]?){7}|[a-z0-9_-]{24,}/i.test(
    value,
  )
}

/** Only explicit edits can create facts. The caller supplies the server clock and identity. */
export function editFacts(
  facts: MemoryFact[],
  change: Exclude<PersonalChange, { op: 'rules' | 'pause' }>,
  now: number,
  newId: () => string,
) {
  if (change.op === 'delete' || change.op === 'forget') {
    const next = facts.filter((f) => (change.op === 'delete' ? f.id !== change.id : f.text !== change.text))
    return next.length === facts.length ? undefined : next
  }
  const old = change.op === 'save' ? change.id : undefined
  if (old && !facts.some((f) => f.id === old)) return
  if (facts.some((f) => f.text === change.text && f.id !== old)) return
  if (!old && facts.length >= 200) return
  const fact: MemoryFact = {
    id: old ?? newId(),
    text: change.text,
    source: change.op === 'save' ? 'settings' : 'chat',
    at: now,
    confidence: 1,
    private: (change.op === 'save' && change.private) || sensitive(change.text),
  }
  return [fact, ...facts.filter((f) => f.id !== old)]
}
