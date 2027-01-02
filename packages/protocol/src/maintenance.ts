import * as z from 'zod'
import { DraftName } from './templates.js'

export const bundledSkills = [
  'pitter-3d',
  'pitter-agents',
  'pitter-arch-review',
  'pitter-ast-grep',
  'pitter-browser',
  'pitter-capture',
  'pitter-computer',
  'pitter-data-scientist',
  'pitter-debugging',
  'pitter-design',
  'pitter-document',
  'pitter-drive',
  'pitter-game',
  'pitter-hyperplan',
  'pitter-knowledge',
  'pitter-release-check',
  'pitter-script-review',
  'pitter-security-review',
  'pitter-team',
  'pitter-terminals',
  'pitter-tickets',
  'pitter-tools',
  'pitter-trading',
  'pitter-trends',
  'pitter-ux-review',
  'pitter-video-production',
  'pitter-video',
  'pitter-work',
  'pitter-workspaces',
] as const

export const MarkReview = z.strictObject({
  name: z.enum([...bundledSkills, ...DraftName.options]),
  model: z.string().min(1),
  approved: z.literal(true),
})
export const DoctorState = z.object({
  models: z.array(z.object({ id: z.string(), family: z.string(), firstSeenAt: z.number(), lastSeenAt: z.number() })),
  reviewed: z.record(z.string(), z.object({ model: z.string(), family: z.string(), at: z.number() })),
})
export type DoctorState = z.infer<typeof DoctorState>
export type ReviewPlace = { hostId: string; worktreeId: string }
export type SeenModel = DoctorState['models'][number] & {
  agent: string
  place?: ReviewPlace
  status: 'new' | 'later' | 'muted'
}
export type MemoryNotice = {
  id: string
  name: string
  lines: number
  changed: boolean
  place: ReviewPlace
  agent: string
  model?: string
}
export type Maintenance = { models: SeenModel[]; memories: MemoryNotice[]; folders: string[] }
export const MaintenanceAction = z.object({
  v: z.literal(1),
  type: z.literal('maintenance.action'),
  reqId: z.string().min(1),
  id: z.string().min(1),
  action: z.enum(['later', 'muted', 'new', 'backup', 'dismiss']),
})
export type MaintenanceAction = z.infer<typeof MaintenanceAction>

export function reviewDraft(model: string, folders: string[], ko: boolean, memory = false) {
  const goal = memory
    ? ko
      ? 'MEMORY.md에서 중복되거나 오래된 항목을 찾아 정리할 내용을 제안해 주세요.'
      : 'Identify duplicate and outdated entries in MEMORY.md and propose a cleanup.'
    : ko
      ? '스킬과 템플릿, 봇 지침을 검토하고 이 모델이 반복해서 실수하는 부분만 짧고 검증 가능한 지침으로 제안해 주세요.'
      : 'Review skills, templates and bot instructions. Keep guidance brief, testable and focused on recurring mistakes by this model.'
  return [
    goal,
    ko
      ? '파일을 변경하거나 명령으로 수정하지 마세요. 검토용 diff만 답변에 작성해 주세요.'
      : 'Do not change files or run modifying commands. Return only a proposed diff for human review.',
    model,
    ...(memory
      ? ['MEMORY.md']
      : [
          bundledSkills.join(', '),
          DraftName.options.join(', '),
          ...(folders.length ? folders : ['<bot>']).map((f) => f + '/AGENTS.md, ' + f + '/MEMORY.md'),
        ]),
  ].join('\n')
}
