import * as z from 'zod'

const line = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .regex(/^[^\r\n\0]+$/)
const owner = z.union([z.strictObject({ assistant: z.literal(true) }), z.strictObject({ memberId: line })])
const worktree = z.strictObject({ hostId: line, worktreeId: z.string().min(1).max(4096) })
export const EvidenceInput = z.strictObject({
  kind: z.enum(['test', 'command', 'diff', 'file', 'link', 'commit', 'note']),
  ref: z
    .string()
    .trim()
    .min(1)
    .max(2048)
    .regex(/^[^\r\n\0]+$/),
  digest: z
    .string()
    .regex(/^[0-9a-f]{64}$/i)
    .optional(),
})
export const Evidence = EvidenceInput.extend({
  at: z.int(),
  verified: z.enum(['yes', 'no', 'unknown']).optional(),
  verifiedAt: z.int().optional(),
})
export type Evidence = z.infer<typeof Evidence>
export const GoalProgress = z.strictObject({
  status: z.enum(['doing', 'done', 'blocked', 'skipped']),
  note: z.string().trim().max(2000).optional(),
})
export const GoalStep = GoalProgress.extend({
  id: line,
  n: z.int().positive(),
  title: line,
  status: z.enum(['pending', 'doing', 'done', 'blocked', 'skipped']),
  evidence: z.array(Evidence).max(100),
}).refine((s) => s.status !== 'done' || s.evidence.length > 0, 'Add evidence before marking this step done.')
export type GoalStep = z.infer<typeof GoalStep>
export const GoalStart = z.strictObject({
  title: line,
  acceptance: z.array(line).max(100),
  steps: z.array(line).min(1).max(100),
  owner,
  ticket: line.optional(),
  worktreeId: worktree.shape.worktreeId.optional(),
})
export type GoalStart = z.infer<typeof GoalStart>
export const Goal = GoalStart.omit({ worktreeId: true }).extend({
  id: line,
  status: z.enum(['active', 'paused', 'done', 'dropped']),
  worktree: worktree.optional(),
  steps: z.array(GoalStep).min(1).max(100),
  createdAt: z.int(),
  updatedAt: z.int(),
  profileHash: line.optional(),
})
export type Goal = z.infer<typeof Goal>

export function parseGoalDraft(text: string) {
  let title = ''
  const acceptance: string[] = [],
    steps: string[] = []
  let items = steps
  for (const raw of text.split(/\r?\n/)) {
    const s = raw.trim()
    if (/^#\s+/.test(s) && !title) title = s.replace(/^#\s+/, '')
    else if (/^##\s+/.test(s)) items = /^##\s+(acceptance|criteria|수용 기준)/i.test(s) ? acceptance : steps
    else if (/^(?:[-*+]|\d+[.)])\s+/.test(s)) items.push(s.replace(/^(?:[-*+]|\d+[.)])\s+(?:\[[xX ]\]\s*)?/, ''))
  }
  return { title, acceptance, steps }
}
export const GOAL_RESUME = '[Pitter goal resume JSON]\n'
export function goalMarkdown(goal: Goal) {
  const next = goal.steps.find((s) => s.status !== 'done' && s.status !== 'skipped')
  return [
    '# ' + goal.title,
    goal.id + ' · ' + goal.status,
    '## Acceptance',
    ...goal.acceptance.map((s) => '- ' + s),
    '## Steps',
    ...goal.steps.flatMap((s) => [
      s.n + '. [' + s.status + '] ' + s.title,
      ...(s.note ? ['   ' + s.note] : []),
      ...s.evidence.map((e) => {
        const verdict =
          e.verified === 'yes'
            ? e.kind === 'link'
              ? 'URL syntax only'
              : 'Verified'
            : e.verified === 'no'
              ? 'Failed'
              : ['test', 'command'].includes(e.kind)
                ? 'Rerun needed'
                : 'Unverified'
        return '   - ' + verdict + ' · ' + e.kind + ' · ' + e.ref
      }),
    ]),
    'Next: ' + (next?.title ?? 'No remaining steps.'),
  ].join('\n')
}

/** Shared with the CLI risk registry. Verification writes results to the goal. */
export const GOAL_RISK = {
  'goal list': 'read',
  'goal show': 'read',
  'goal resume': 'read',
  'goal start': 'change',
  'goal step': 'change',
  'goal evidence': 'change',
  'goal verify': 'change',
} as const

/** Fixed, side-effect-free local CLI routes only. No arbitrary path, flags, or method. */
export function goalBatchPath(command: string, args: unknown) {
  if (command === 'goal list') {
    z.strictObject({}).parse(args)
    return '/goals'
  }
  if (command !== 'goal show' && command !== 'goal resume') return undefined
  const { goal } = z.strictObject({ goal: z.string().regex(/^[\w-]+$/) }).parse(args)
  return '/goals/' + goal + (command === 'goal resume' ? '/resume' : '')
}
