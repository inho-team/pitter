import * as z from 'zod'

export const PromptProfileId = z.enum(['claude', 'gpt', 'gemini', 'deepseek', 'glm', 'kimi', 'grok', 'generic'])
export type PromptProfileId = z.infer<typeof PromptProfileId>
export const ProfileAdapter = z
  .string()
  .max(8000)
  .refine((s) => !/\[(Pitter|Krill) 사용자 요청\]|\0/.test(s))
export const PromptProfile = z.strictObject({
  id: PromptProfileId,
  version: z.number().int().positive(),
  match: z.strictObject({
    engines: z.array(z.enum(['claude', 'codex', 'gemini'])).optional(),
    modelPrefixes: z.array(z.string().min(1)).optional(),
  }),
  instructionFile: z.enum(['CLAUDE.md', 'AGENTS.md', 'GEMINI.md']),
  adapter: ProfileAdapter,
  toolNotes: z.string().optional(),
  hash: z.string(),
})
export type PromptProfile = z.infer<typeof PromptProfile>
export type ProfileTarget = {
  engine?: string | undefined
  model?: string | null | undefined
  promptProfile?: PromptProfileId | null | undefined
}

export const familyMatches = {
  claude: { engines: ['claude'], modelPrefixes: ['claude-'] },
  gpt: { engines: ['codex'], modelPrefixes: ['gpt-', 'o3', 'o4'] },
  gemini: { engines: ['gemini'], modelPrefixes: ['gemini-'] },
  deepseek: { modelPrefixes: ['deepseek'] },
  glm: { modelPrefixes: ['glm'] },
  kimi: { modelPrefixes: ['kimi'] },
  grok: { modelPrefixes: ['grok'] },
} satisfies Record<Exclude<PromptProfileId, 'generic'>, PromptProfile['match']>

const families = Object.entries(familyMatches).map(([id, match]) => ({ id: id as PromptProfileId, match }))

// A manually chosen prompt profile changes the instructions, not the underlying model.
export function modelFamily({ engine, model }: ProfileTarget) {
  const id = matchProfile({ engine, model }, families)
  return id === 'generic' ? undefined : id
}

export function matchProfile(
  target: ProfileTarget,
  profiles: readonly Pick<PromptProfile, 'id' | 'match'>[],
): PromptProfileId {
  if (target.promptProfile) return target.promptProfile
  const model = target.model?.trim().toLowerCase() ?? ''
  const names = [model, model.split('/').at(-1)!, model.split(':').at(-1)!]
  let longest = 0
  let best: PromptProfileId | undefined
  for (const { id, match } of profiles) {
    for (const prefix of match.modelPrefixes ?? []) {
      if (prefix.length > longest && names.some((name) => name.startsWith(prefix.toLowerCase()))) {
        best = id
        longest = prefix.length
      }
    }
  }
  return best ?? profiles.find((p) => p.match.engines?.some((e) => e === target.engine))?.id ?? 'generic'
}

export function profileSection(p: PromptProfile) {
  return p.adapter || p.toolNotes
    ? ['[Pitter 모델 프로필: ' + p.id + ' v' + p.version + ']', p.adapter, p.toolNotes].filter(Boolean).join('\n')
    : ''
}

export const EffectiveProfile = z.strictObject({ profile: PromptProfile, instructions: z.string() })
