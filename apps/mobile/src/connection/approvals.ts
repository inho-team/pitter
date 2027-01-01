import { executionHeaders } from '../state/admin'
import type { ApprovalDecision, ApprovalPreview } from '@pitter/protocol'
import { call, type Credentials, type Fetch } from './api'

export function approvalApi(send: Fetch, c: Credentials, id: string) {
  const path = '/api/v1/approvals/' + encodeURIComponent(id)
  return {
    preview: async () => (await call(send, c, path)) as ApprovalPreview,
    decide: (body: ApprovalDecision) =>
      call(send, c, path + '/decision', {
        method: 'POST',
        body,
        ...(body.decision === 'approve' ? executionHeaders() : {}),
      }),
  }
}

/** Only an explicit authentication-required iOS action reaches this path. Never queue it. */
export async function notificationDecision(
  send: Fetch,
  c: Credentials,
  id: string,
  decision: 'approve' | 'deny',
  active: () => boolean,
) {
  const api = approvalApi(send, c, id)
  const request = await api.preview()
  if (!active()) return
  if (request.id !== id || request.state !== 'pending' || !request.token) return false
  if (decision === 'approve' && (!request.quick || request.risk !== 'irreversible')) return false
  await api.decide({ decision, token: request.token, digest: request.digest })
  return true
}
