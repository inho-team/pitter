import type { CliSend } from '@pitter/protocol'
import type { Approvals } from '../shared/approvals.js'
import { LookupError } from '../shared/errors.js'
import { approvedSend } from '../shared/send-budget.js'

export async function directSend<T>(
  id: string,
  q: CliSend,
  local: boolean,
  approvals: Pick<Approvals, 'wait'> | undefined,
  signal: AbortSignal,
  send: () => Promise<T>,
) {
  const denied = new LookupError(403, 'Only a person on this computer can approve an extra request.')
  if (!local || q.from.me || !approvals || signal.aborted) throw denied
  const decision = await approvals.wait({
    operation: 'usage.extra',
    localOnly: true,
    summary: 'Send one message beyond the spending limit?',
    target: id,
    impact: 'This message can incur charges above your limit. The next message still needs to fit the budget.',
    inspect: () => [id, q.requestId, q.body, q.host],
    signal,
  })
  if (decision !== 'approved' || signal.aborted) throw denied
  return approvedSend(id, q.requestId, send)
}
