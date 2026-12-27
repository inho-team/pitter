import * as z from 'zod'

const key = z.string().min(1)
const scope = { hostId: key, worktreeId: key }
export const PastSessionRequest = z.discriminatedUnion('action', [
  z.strictObject({ ...scope, action: z.literal('list') }),
  z.strictObject({ ...scope, action: z.literal('attach'), id: key }),
  z.strictObject({ ...scope, action: z.literal('resume'), id: key }),
  z.strictObject({ ...scope, action: z.literal('delete'), id: key, confirmed: z.literal(true) }),
])
export type PastSessionRequest = z.infer<typeof PastSessionRequest>

export type PastSession = {
  id: string
  agent: string
  title: string
  updatedAt: string
  action: 'attach' | 'resume' | 'unavailable' | 'unknown'
  deletable: boolean
}
export type PastSessionResult =
  | { action: 'list'; sessions: PastSession[] }
  | { action: 'chat'; sessionId: string }
  | { action: 'terminal'; terminalId: string }
  | { action: 'deleted' }
