import type { DebugNetwork, DebugReply } from '@pitter/protocol'
import type { WebContents } from 'electron'

const LIMIT = 200
const methods = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'CONNECT', 'TRACE'])
type Capture = { pending: Map<number, number>; rows: DebugNetwork[] }
// A replacement view must never inherit consent from the old view with the same page id.
const captures = new WeakMap<WebContents, Capture>()

export function debugNetwork(wc: WebContents, action: 'start' | 'read' | 'stop'): DebugReply {
  if (action === 'start' && !captures.has(wc)) captures.set(wc, { pending: new Map(), rows: [] })
  const network = captures.get(wc)?.rows.slice() ?? []
  if (action === 'stop') captures.delete(wc)
  return { active: captures.has(wc), network }
}

export function forgetNetwork(wc: WebContents): void {
  captures.delete(wc)
}

export function requestStarted(d: Electron.OnBeforeRequestListenerDetails): void {
  const pending = d.webContents && captures.get(d.webContents)?.pending
  if (!pending) return
  pending.set(d.id, d.timestamp)
  if (pending.size > LIMIT) pending.delete(pending.keys().next().value!)
}

function traceIdOf(headers?: Record<string, string[]>): string | undefined {
  if (!headers) return
  const key = Object.keys(headers).find((k) => k.toLowerCase() === 'traceparent')
  const value = key && headers[key]?.[0]
  const match = value && /^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/.exec(value)
  if (match && !/^0+$/.test(match[1]!) && !/^0+$/.test(match[2]!)) return match[1]
}

type Finished =
  | Electron.OnCompletedListenerDetails
  | Electron.OnBeforeRedirectListenerDetails
  | Electron.OnErrorOccurredListenerDetails

export function requestFinished(d: Finished): void {
  const capture = d.webContents && captures.get(d.webContents)
  const started = capture?.pending.get(d.id)
  if (!capture || started === undefined) return
  capture.pending.delete(d.id)
  const url = URL.parse(d.url)
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.origin.length > 280) return
  const traceId = 'responseHeaders' in d && traceIdOf(d.responseHeaders)
  capture.rows.push({
    origin: url.origin,
    method: methods.has(d.method) ? d.method : 'OTHER',
    status: 'statusCode' in d ? d.statusCode : 0,
    durationMs: Math.max(0, Math.round(d.timestamp - started)),
    ...(traceId ? { traceId } : {}),
  })
  if (capture.rows.length > LIMIT) capture.rows.shift()
}
