import * as z from 'zod'

const cap = (max: number, initial = max) => z.number().int().positive().max(max).default(initial)
export const AgentTeamLimits = z.strictObject({
  maxMembers: cap(8, 4),
  maxParallelMembers: cap(4),
  maxMessagesPerRun: cap(200),
  messagePayloadMaxBytes: cap(32768),
  recipientUnreadMaxBytes: cap(262144),
  maxWallClockMinutes: cap(60),
  maxMemberTurns: cap(100),
})
export type AgentTeamLimits = z.infer<typeof AgentTeamLimits>
const key = z.string().trim().min(1).max(256)
const id = z.uuid()
const task = z.number().int().positive()
const body = z
  .string()
  .max(32768)
  .refine((s) => !!s.trim())
export const TeamAction = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('start'), members: z.array(key).min(1).max(8), limits: AgentTeamLimits }),
  z.strictObject({ op: z.literal('send'), id, to: key, body }),
  z.strictObject({ op: z.literal('inbox'), id }),
  z.strictObject({ op: z.literal('ack'), id, seq: task }),
  z.strictObject({ op: z.literal('create'), id, title: key, body }),
  z.strictObject({ op: z.literal('list'), id }),
  z.strictObject({ op: z.literal('claim'), id, task }),
  z.strictObject({
    op: z.literal('update'),
    id,
    task,
    state: z.enum(['done', 'failed', 'released']),
    result: body.optional(),
  }),
  z.strictObject({ op: z.literal('wrap'), id }),
  z.strictObject({ op: z.literal('answer'), id, accept: z.boolean() }),
  z.strictObject({ op: z.literal('stop'), id }),
  z.strictObject({ op: z.literal('current') }),
])
export type TeamAction = z.infer<typeof TeamAction>
export const TeamRequest = z.strictObject({ me: key.optional(), action: TeamAction })
export type TeamTask = {
  id: number
  title: string
  body: string
  state: 'open' | 'claimed' | 'done' | 'failed' | 'released'
  claimedBy?: string
  claimedAt?: number
  result?: string
}
export type TeamMessage = { seq: number; from: string; to: string; body: string; createdAt: number; pending: string[] }
export type TeamMember = { id: string; session: string; worktree: string; turns: number; accepted: boolean }
export type AgentTeamRun = {
  id: string
  host: string
  lead: string
  members: TeamMember[]
  limits: AgentTeamLimits
  status: 'running' | 'waiting' | 'stopping' | 'stopped'
  createdAt: number
  endedAt?: number
  messages: TeamMessage[]
  tasks: TeamTask[]
}
