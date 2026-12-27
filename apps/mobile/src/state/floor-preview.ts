import { BROWSER_AGENT_SIZE, type BrowserSpaceView, type BrowserActivity } from '@pitter/protocol'
import type { FloorRow } from './work-floor'

/** No fallback to another tab when the agent's last page is gone. */
export function previewTarget(row: FloorRow, space: BrowserSpaceView | undefined) {
  if (
    row.state !== 'working' ||
    !row.chat ||
    !space ||
    space.id !== row.space ||
    space.state !== 'agent' ||
    space.kept ||
    space.ask
  )
    return
  if (space.session?.hostId !== row.chat.hostId || space.session.sessionId !== row.chat.sessionId) return
  const last = space.last
  const page = space.pages.find((p) => p.id === last?.pageId)
  if (!page || page.sleeping || page.error || page.passkey || page.loading) return
  return { key: JSON.stringify([row.key, space.id, page.id, page.loads]), page: page.id, point: clickPoint(last) }
}

function clickPoint(last: BrowserActivity | undefined) {
  const { width, height } = BROWSER_AGENT_SIZE
  const p = last?.point
  return p && !last?.error && p.x >= 0 && p.x < width && p.y >= 0 && p.y < height
    ? { x: p.x / width, y: p.y / height }
    : undefined
}
