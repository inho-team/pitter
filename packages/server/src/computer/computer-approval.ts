import type { ComputerAccess, ComputerActionKind, ComputerAppRef, CliComputerAct } from '@pitter/protocol'
import type { At } from '../callers/cli-caller.js'
import { LookupError } from '../shared/errors.js'
import { describe } from './computer-target.js'

export type Grant = {
  policy?: Pick<import('@pitter/protocol').ComputerPolicy, 'mode' | 'until'>
  access: ComputerAccess
  id: string
  key: string
  chat: { hostId: string; sessionId: string }
  at: At
  app: ComputerAppRef
  /** Value used to launch an app that is not running. */
  launch?: string
  used: number
  intervention: AbortController
  busy: number
  live: boolean
  /** Elements last read per window (number → kind and name). Used to show on the card what will be pressed. */
  seen: Map<number | null, Map<number, string>>
  last?: number | null
  /** Kinds of actions that brought the app to the front by themselves. */
  mustFront: Set<ComputerActionKind>
  /** Actions allowed to bring the window to the front, and when that ends. */
  fronts: Map<string, number>
  noFronts: Set<string>
}

/** Invalidate pending reviews and one-time foreground approvals, keeping the app grant. */
export function interruptGrant(g: Grant) {
  const previous = g.intervention
  g.intervention = new AbortController()
  previous.abort()
  g.fronts.clear()
}

export type ReviewAction = Pick<import('../shared/approvals.js').Approvals, 'wait'>

export async function reviewAction(
  review: ReviewAction,
  g: Grant,
  q: CliComputerAct,
  window: number | undefined,
  signal: AbortSignal,
) {
  const inspect = () => [g.live, g.id, describe(g, q.action, window).print]
  const target = [g.at.host, g.app.name, g.app.id, describe(g, q.action, window).on].filter(Boolean).join(' · ')
  const state = await review.wait({
    operation: 'computer.use',
    target,
    summary: q.action.kind,
    impact: JSON.stringify(q.action),
    signal: AbortSignal.any([signal, g.intervention.signal]),
    inspect,
  })
  if (state !== 'approved' || !g.live) throw new LookupError(403, 'Approval required.')
  signal.throwIfAborted()
}
