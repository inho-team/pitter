import { ChannelError } from '@pitter/protocol'
import { type ChannelWork, waitForTurn } from './channel-work.js'

export function stopOnAbort(work: ChannelWork, sessionId: string, signal: AbortSignal) {
  const stop = () => {
    void work.stopAgent(sessionId).catch(() => {})
  }
  if (signal.aborted) {
    stop()
    signal.throwIfAborted()
  }
  signal.addEventListener('abort', stop, { once: true })

  return stop
}

export async function waitForWorkflowReport(
  work: ChannelWork,
  sessionId: string,
  requestId: string,
  signal: AbortSignal,
  update: (sessionId: string, waiting: boolean) => void,
  settled: () => void,
) {
  let waiting = false
  for (;;) {
    signal.throwIfAborted()
    const result = await waitForTurn(work, sessionId, requestId)
    signal.throwIfAborted()
    if (result.status === 'timed_out') {
      if (waiting !== !!result.blockedOn) {
        waiting = !!result.blockedOn
        update(sessionId, waiting)
      }
      continue
    }
    if (result.status === 'done') settled()
    if (result.status !== 'done' || result.outcome !== 'success')
      throw new ChannelError('The work did not finish. Check the session.')
    const answer = result.answer
    if (!answer?.trim()) throw new ChannelError('The result of this step could not be confirmed.')
    if (answer.trimStart().startsWith('[중단]')) throw new ChannelError(answer.slice(0, 1200))
    return answer
  }
}
