import { ChannelError } from '@pitter/protocol'
import type { OrcaConnection } from '../orca/client.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import { tailOf } from '../tasks/task-text.js'

export function stopOnAbort(
  deps: Pick<OrcaDeps, 'stopAgent'>,
  conn: OrcaConnection,
  sessionId: string,
  signal: AbortSignal,
) {
  const stop = () => {
    void deps.stopAgent(conn, sessionId, 0, { conversationStop: true }).catch(() => {})
  }
  if (signal.aborted) {
    stop()
    signal.throwIfAborted()
  }
  signal.addEventListener('abort', stop, { once: true })

  return stop
}

export async function waitForWorkflowReport(
  deps: Pick<OrcaDeps, 'waitForAgent' | 'readAgent'>,
  conn: OrcaConnection,
  sessionId: string,
  requestId: string,
  marker: string,
  signal: AbortSignal,
  update: (sessionId: string, waiting: boolean) => void,
  settled: () => void,
) {
  let waiting = false
  for (;;) {
    signal.throwIfAborted()
    const result = await deps.waitForAgent(conn, { requestId, timeoutMs: 10000 })
    signal.throwIfAborted()
    if (result.status === 'timed_out') {
      if (result.sessionId && result.sessionId !== sessionId) throw new ChannelError('Check the session.')
      if (waiting !== !!result.blockedOn) {
        waiting = !!result.blockedOn
        update(sessionId, waiting)
      }
      continue
    }
    if (result.status === 'done' || result.status === 'refused') settled()
    if (result.status !== 'done' || result.shared || result.outcome !== 'success')
      throw new ChannelError('The work did not finish. Check the session.')
    const { entries } = await deps.readAgent(conn, { id: sessionId, limit: 80 })
    const ask = entries.findLast((e) => e.kind === 'message' && e.role === 'user')
    const { answer } = tailOf(entries)
    if (ask?.kind !== 'message' || !ask.text.includes(marker) || !answer?.trim())
      throw new ChannelError('The result of this step could not be confirmed.')
    if (answer.trimStart().startsWith('[중단]')) throw new ChannelError(answer.slice(0, 1200))
    return answer
  }
}
