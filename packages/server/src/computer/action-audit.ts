import { randomUUID } from 'node:crypto'
import type {
  CliComputerAct,
  CliComputerActed,
  CliComputerOpened,
  ComputerAction,
  TimelineEvent,
} from '@pitter/protocol'
import { LookupError } from '../shared/errors.js'
import { FrameStale } from './computer-errors.js'
import type { Work } from './computer-permissions.js'
import type { ComputerTimeline } from './computer-timeline.js'

// Do not copy UI labels, window titles, action names or error strings. Any of these may echo typed text.
function target(a: ComputerAction, secure: boolean) {
  if (a.kind === 'key')
    return !secure &&
      /^(?:(?:cmd|ctrl|alt|shift|option|control|command|meta)\+)+(?:[a-z0-9]|enter|tab|escape|space|backspace)$/i.test(
        a.key,
      )
      ? a.key
      : 'masked'
  if (a.kind === 'drag')
    return a.fromAt && a.toAt ? `(${a.fromAt.x}, ${a.fromAt.y}) → (${a.toAt.x}, ${a.toAt.y})` : `#${a.from} → #${a.to}`
  if ('at' in a && a.at) return `(${a.at.x}, ${a.at.y})`
  if ('element' in a && a.element !== undefined) return '#' + a.element
}
function failure(event: TimelineEvent, error: unknown) {
  const status = error instanceof LookupError ? error.status : undefined
  const message = error instanceof LookupError ? error.message : ''
  if (message.includes('screen is locked')) event.reason = 'locked'
  if (message.includes('Secure keyboard')) event.reason = 'secure'
  if (event.kind === 'type' && (event.segments ?? 0) > 1) {
    event.result = 'not_verified'
    event.resultCode = 'partial'
  } else if (message.includes('The user stopped') || (error instanceof Error && error.name === 'AbortError')) {
    event.result = 'stopped'
    event.resultCode = 'interrupted'
  } else if (status === 504) {
    event.result = 'not_verified'
    event.resultCode = 'unconfirmed'
  } else {
    event.result = status === 403 || error instanceof FrameStale ? 'refused' : 'failed'
    event.resultCode =
      event.reason !== 'privacy'
        ? event.reason
        : status === 403
          ? 'permission'
          : status === 400 || error instanceof FrameStale
            ? 'stale'
            : 'unavailable'
  }
}
function auditEntry(start: number, w: Work, q: CliComputerAct | undefined, secure: boolean): TimelineEvent {
  const a = q?.action
  return {
    id: randomUUID(),
    at: new Date(start).toISOString(),
    durationMs: 0,
    hostId: w.at.hostId,
    chat: w.chat,
    app: { id: w.found.app.id, name: w.found.app.name.slice(0, 200) },
    kind: a?.kind ?? 'open',
    target: a ? target(a, secure) : undefined,
    window: q?.window,
    front: !!q?.front,
    shot: 'withheld',
    reason: secure ? 'secure' : 'privacy',
    ...(a && 'text' in a ? { chars: [...a.text].length } : {}),
    ...(a?.kind === 'type' ? { segments: 0 } : {}),
    result: 'failed',
  }
}
export async function auditAction<T extends CliComputerActed | CliComputerOpened>(
  timeline: ComputerTimeline,
  w: Work,
  q: CliComputerAct | undefined,
  secure: boolean,
  now: () => number,
  run: (segment: () => void) => Promise<T>,
) {
  const start = now()
  const event = auditEntry(start, w, q, secure)
  try {
    const result = await run(() => {
      if (event.segments !== undefined) event.segments++
    })
    if ('state' in result && result.state === 'waiting') event.result = 'waiting'
    else {
      event.front = result.front
      if ('verified' in result) {
        event.window = result.view.window.id ?? q?.window
        event.result = result.verified ? 'verified' : 'not_verified'
        if (!result.verified)
          event.resultCode = result.why?.startsWith('Typing stopped early') ? 'partial' : 'unconfirmed'
      } else event.result = 'sent'
    }
    return result
  } catch (error) {
    failure(event, error)
    throw error
  } finally {
    if (event.reason !== 'privacy' && event.kind === 'key') event.target = 'masked'
    event.durationMs = Math.max(0, now() - start)
    timeline.append(event)
  }
}
