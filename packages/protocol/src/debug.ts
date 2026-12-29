import * as z from 'zod'
const id = z.string().min(1).max(4096)
export const DebugBreakpoint = z.strictObject({ file: id, line: z.number().int().positive().max(10000000) })
export type DebugBreakpoint = z.infer<typeof DebugBreakpoint>
export const DebugAction = z.enum(['continue', 'next', 'in', 'out', 'pause'])
export type DebugAction = z.infer<typeof DebugAction>
export type DebugProfile = {
  id: string
  label: string
  command?: string
  kind: 'script' | 'node' | 'python'
  program: string
  args: string[]
  digest: string
}
export type DebugFrame = { name: string; file: string; line: number; locals: Record<string, string> }
export type DebugLine = {
  seq: number
  at: string
  channel: 'stdout' | 'stderr'
  text: string
  location?: DebugBreakpoint
}
export type DebugRun = {
  id: string
  project: string
  profile: DebugProfile
  phase: 'starting' | 'running' | 'paused' | 'ended'
  generation: number
  frames: DebugFrame[]
  startedAt: string
  code?: number | null
  parent?: string
  breakpoint?: DebugBreakpoint
}
export type DebugNetwork = { method: string; origin: string; status: number; durationMs: number; traceId?: string }
const project = z.strictObject({ project: id })
const run = project.extend({ id })
export const DebugRequest = z.discriminatedUnion('op', [
  project.extend({ op: z.literal('list') }),
  project.extend({
    op: z.literal('start'),
    profile: id,
    digest: id,
    breakpoint: DebugBreakpoint.optional(),
    parent: id.optional(),
  }),
  run.extend({ op: z.literal('read'), after: z.number().int().nonnegative().default(0) }),
  run.extend({
    op: z.literal('control'),
    generation: z.number().int().nonnegative(),
    action: z.union([DebugAction, z.literal('stop')]),
  }),
  run.extend({ op: z.literal('source'), file: id, line: z.number().int().positive() }),
  run.extend({
    op: z.literal('patch'),
    file: id,
    digest: id,
    oldText: z.string().min(1).max(8192),
    newText: z.string().max(8192),
  }),
  z.strictObject({ op: z.literal('network'), page: id, action: z.enum(['start', 'read', 'stop']) }),
])
export type DebugRequest = z.infer<typeof DebugRequest>
export type DebugReply = {
  profiles?: DebugProfile[]
  runs?: DebugRun[]
  run?: DebugRun
  lines?: DebugLine[]
  gap?: boolean
  source?: { file: string; first: number; lines: string[]; digest: string }
  network?: DebugNetwork[]
  active?: boolean
}
