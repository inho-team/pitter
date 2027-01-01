import { executionHeaders } from '../state/admin'
import type { AgentAnswer, AgentItem, AnswerOutcome } from '@pitter/protocol'
import type { SessionRef } from '../state/views'
import { call, RequestFailed, type Credentials, type Fetch } from './api'

export function notificationReply(
  doFetch: Fetch,
  c: Credentials,
  unlock: () => Promise<boolean>,
  active: () => boolean,
) {
  async function send(
    { hostId, sessionId }: SessionRef,
    item: AgentItem,
    choice: string | AgentAnswer[],
  ): Promise<AnswerOutcome> {
    try {
      if (typeof choice === 'string' && !(await unlock())) return 'failed'
      if (!active()) return 'gone'
      const action =
        typeof choice === 'string'
          ? { type: 'agent.approve', optionId: choice }
          : { type: 'agent.answer', answers: choice }
      const result = await call(doFetch, c, '/api/v1/push/app/reply', {
        method: 'POST',
        ...(typeof choice === 'string' ? executionHeaders() : {}),
        body: { v: 1, reqId: 'notification', hostId, sessionId, itemId: item.id, revision: item.revision, ...action },
      })
      return result && typeof result === 'object' && 'ok' in result && result.ok === true ? 'sent' : 'unknown'
    } catch (e) {
      if (!(e instanceof RequestFailed)) return 'failed'
      if (e.code === 'request_gone') return 'gone'
      if (e.code === 'answer_unsupported' || e.status === 404) return 'unsupported'
      if (e.code === 'outcome_unknown' || e.reason === 'unreachable') return 'unknown'
      return 'failed'
    }
  }
  return { approve: send, answer: send }
}
