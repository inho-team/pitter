import type { CliTaskState } from '@pitter/protocol'
import type { SavedTask } from '../storage/records.js'
import type { TaskStore } from './task-store.js'

// One piece of work handed out again and again forms a chain, linked by retryOf. This counts how its tries went.

/** Tries that failed in a row before the same work stops being handed out again. */
export const FAILURES_MAX = 3

/** What one try says about the chain: failed advances the count, finished clears it, anything else leaves it. */
const COUNTS: Partial<Record<CliTaskState, 'failed' | 'finished'>> = {
  // The turn ended with an error, or it went quiet without writing a result line.
  failed: 'failed',
  stopped: 'failed',
  // The worker finished, so earlier failures no longer describe this work.
  done: 'finished',
  // not_done and question are the worker's own report, and halted, dropped and closed are the user stopping the work.
}

/**
 * How a try ended. A task that was handed out again keeps that in outcome, because its own state becomes retried.
 * Tasks saved before outcome existed fall back to their last news, which is the result the news announced.
 */
export const outcomeOf = (t: SavedTask): CliTaskState | undefined =>
  t.state === 'retried' ? (t.outcome ?? t.news?.state) : t.state

/** The tries of one chain, oldest first: from the try the user reopened, or the first try, up to this one. */
export function chainOf(tasks: TaskStore, t: SavedTask): SavedTask[] {
  const chain = [t]
  for (let at = t; !at.reopened && at.retryOf;) {
    const before = tasks.get(at.retryOf)
    if (!before || chain.includes(before)) break
    chain.unshift(before)
    at = before
  }
  return chain
}

/** Tries that failed in a row at the end of the chain. */
export function failuresOf(tasks: TaskStore, t: SavedTask): number {
  let failures = 0
  for (const attempt of chainOf(tasks, t)) {
    const counts = COUNTS[outcomeOf(attempt) ?? 'working']
    if (counts === 'failed') failures += 1
    else if (counts === 'finished') failures = 0
  }
  return failures
}

/** What the lists and the task screen show about the chain. Nothing is shown while no try has failed. */
export function chainStatus(tasks: TaskStore, t: SavedTask) {
  const failures = failuresOf(tasks, t)
  return {
    ...(failures ? { failures } : {}),
    ...(failures >= FAILURES_MAX ? { circuitBroken: true as const } : {}),
    ...(t.reopened ? { reopened: true as const } : {}),
  }
}
