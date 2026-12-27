import * as z from 'zod'
import { resolveDraft, starter, type DraftLayers, type StarterDraft } from './templates.js'

export const RefinePrompt = z.strictObject({
  text: z.string().trim().min(1).max(16000),
  language: z.enum(['ko', 'en']),
})
export type RefinePrompt = z.infer<typeof RefinePrompt>
export const starterNames = ['starter_autonomy', 'starter_checkpoint'] as const
type Name = (typeof starterNames)[number]
type Language = StarterDraft['language']
export type InsertedStarter = { name: Name; body: string; separator: string; occurrence: number }

export function goalCheck(input: string, lang: Language) {
  const text = input.trim()
  if (!text || /^\/[\w-]+(?:\s|$)/.test(text)) return false
  const broad = lang === 'ko' ? /전부|모두|전체|다\s*되게/ : /\b(all|everything|entire|everywhere)\b/i
  const limit = /\b(only|except|within|excluding)\b|에서만|에만|만\s|제외|까지|범위|\.[a-z]{1,6}\b/i
  if (broad.test(text) && !limit.test(text)) return true
  const target =
    /\d|[\w-]+[./][\w-]+|`[^`]+`|화면|버튼|페이지|파일|명령|로그인|검색|\b(screen|page|button|file|command|login|api|pnpm|npm|pytest)\b/i
  const check =
    /확인|검증|테스트|통과|기대|오류|실패|증상|보여|표시|이하|이상|\b(check|verify|tests?|pass|passes|expect\w*|should|error|fails?|show|returns?|pytest|pnpm|npm)\b|\d\s*(ms|초|%)/i
  return (text.length < 40 && !target.test(text)) || !check.test(text)
}

// Track only the paragraph inserted by this control. User edits become ordinary text.
export function starterText(text: string, selected?: InsertedStarter) {
  if (!selected) return text
  const part = selected.separator + selected.body
  let at = -part.length
  for (let i = 0; i <= selected.occurrence; i++) {
    at = text.indexOf(part, at + part.length)
    if (at < 0) return text
  }
  if (!selected.separator && at !== 0) return text
  const rest = text.slice(at + part.length)
  if (rest && !rest.startsWith('\n')) return text
  return text.slice(0, at) + rest
}

export function toggleStarter(text: string, previous: InsertedStarter | undefined, name: Name, body: string) {
  const base = starterText(text, previous)
  if (previous?.name === name && base !== text) return { text: base, selected: undefined }
  const separator = base ? '\n\n' : ''
  const occurrence = base ? base.split(separator + body).length - 1 : 0
  return { text: base + separator + body, selected: { name, body, separator, occurrence } }
}

export function starterOptions(
  text: string,
  selected: InsertedStarter | undefined,
  layers: DraftLayers,
  lang: Language,
  max: number,
) {
  const base = starterText(text, selected)
  const active = base === text ? undefined : selected
  const choices = starterNames.map((name) => {
    const { source, draft } = resolveDraft(layers, name)
    const body = source === 'default' ? starter(name, lang).body : draft.body
    const next = toggleStarter(text, active, name, body)
    return { name, next, disabled: active?.name !== name && (next.text.length > max || !body.trim()) }
  })
  return { active, choices, base, hint: goalCheck(base, lang) }
}

export function refinedText(value: unknown, active: InsertedStarter | undefined, max: number) {
  if (typeof value !== 'string' || !value.trim()) return
  const result = active
    ? toggleStarter(value.trim(), undefined, active.name, active.body)
    : { text: value.trim(), selected: undefined }
  if (result.text.length <= max) return result
}

export function refinementModel(
  hosts: readonly { id: string; isLocal?: boolean; state: string }[],
  available: (host: string) => readonly string[] | undefined,
) {
  const host = hosts.find((h) => h.isLocal && h.state === 'connected')
  if (!host) return
  const agents = available(host.id)
  if (agents?.includes('codex')) return { host: host.id, engine: 'codex' as const, model: 'gpt-5.4-mini' }
  if (agents?.includes('claude')) return { host: host.id, engine: 'claude' as const, model: 'haiku' }
  if (agents?.includes('gemini')) return { host: host.id, engine: 'gemini' as const, model: 'gemini-3.8-flash' }
}
