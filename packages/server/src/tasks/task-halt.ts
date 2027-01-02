import { cleanStop, type CliTask, type CliTaskSend, type CliTaskSent, type CliTaskStopped } from '@pitter/protocol'
import { LookupError } from '../shared/errors.js'
import type { SavedTask } from '../storage/records.js'

/** Result of a stop. halted: the stop was sent and confirmed. idle: there was no turn to stop. settled: a result was decided before that. */
export type Halt = Pick<CliTaskStopped, 'outcome' | 'queued'>

/** What watches handed-out work (TaskWatch). */
export type TaskWatchPort = {
  /** Stops the chat that took the work and stores it as halted. cancel sends the stop. */
  halt(id: string, cancel: () => Promise<void>, timeoutMs: number): Promise<Halt>
  /** Looks again soon. */
  check(id: string): void
  view(t: SavedTask): CliTask
  wait(id: string, timeoutMs: number, signal?: AbortSignal): Promise<{ task: CliTask; timedOut: boolean }>
}

/** Stops the running turn when the caller asked for it, and refuses to go on unless the chat is clear for new text. */
export async function interruptFirst(
  q: CliTaskSend,
  t: SavedTask,
  halt: (t: SavedTask) => Promise<Halt>,
): Promise<CliTaskSent['interrupt']> {
  // Text sent again may already have started the running turn, so that turn is not stopped.
  if (!q.interrupt || t.state !== 'working' || t.round.requestId === q.requestId) return undefined
  requireCleanStop(t.id, await halt(t))
  return 'halted'
}

/** Refuses to send new text after a stop that did not leave the chat clear for it. */
export function requireCleanStop(id: string, halt: Halt) {
  if (cleanStop(halt)) return
  const why = {
    halted: `The turn stopped, but an earlier text is still queued. This text was not sent. Send it again to run both together, or hand the work out again with pitter task retry ${id}.`,
    settled: `The turn ended before the stop. This text was not sent. Read the result with pitter task show ${id}, then send it without --interrupt.`,
    idle: 'There was no turn to stop. This text was not sent. Run the same command again to send it.',
    unconfirmed: `The stop could not be confirmed. This text was not sent. Check the work with pitter task show ${id}, then run the same command again.`,
  }[halt.queued ? 'halted' : halt.outcome]
  throw new LookupError(409, why)
}
