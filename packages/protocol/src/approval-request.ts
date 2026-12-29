import * as z from 'zod'

export type ApprovalRisk = 'read' | 'reversible' | 'irreversible' | 'external'

/** Only server-selected operation identifiers are eligible for a lower risk. */
export function approvalRisk(operation: string): ApprovalRisk {
  switch (operation) {
    case 'practice':
    case 'session.read':
    case 'git.status':
    case 'search':
      return 'read'
    case 'draft':
    case 'git.commit':
    case 'file.edit':
      return 'reversible'
    case 'action.http':
    case 'action.pr':
    case 'email.send':
    case 'channel.send':
    case 'browser.submit':
    case 'computer.use':
    case 'api.write':
      return 'external'
    default:
      return 'irreversible'
  }
}

export type ApprovalRequest = {
  id: string
  quick: boolean
  risk: ApprovalRisk
  target: string
  summary: string
  impact: string
  expiresAt: number
  digest: string
  state: 'pending' | 'approved' | 'denied' | 'stale' | 'expired'
  session?: { hostId: string; sessionId: string; itemId: string; revision: number }
  run?: string
  channelRunId?: string
}
export type ApprovalPreview = ApprovalRequest & { token?: string }
export const ApprovalDecision = z
  .object({ token: z.uuid(), digest: z.string().regex(/^[a-f0-9]{64}$/), decision: z.enum(['approve', 'deny']) })
  .strict()
export type ApprovalDecision = z.infer<typeof ApprovalDecision>
