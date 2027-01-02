import type { Cdp } from './cdp.js'
import type { Frames } from './frames.js'
import { viewSize } from './view-size.js'

/** A spot on the page's screen, as a ratio of its width and height (0..1). */
export type Spot = { x: number; y: number }

/** The element at that spot, looking inside iframes too. The page gets no input. undefined if there is nothing. */
export async function elementAt(
  cdp: Cdp,
  frames: Frames,
  at: Spot,
): Promise<{ node: number; sessionId: string | undefined } | undefined> {
  const view = await viewSize(cdp, frames)
  // A page shown at a phone's size may be zoomed out to fit, and then more than the layout is on screen.
  const seen = (await cdp.send('Page.getLayoutMetrics')).cssVisualViewport
  let x = at.x * Math.max(view.width, seen?.clientWidth ?? 0)
  let y = at.y * Math.max(view.height, seen?.clientHeight ?? 0)
  let sessionId: string | undefined
  for (;;) {
    await cdp.send('DOM.enable', {}, sessionId)
    // This command takes a position in the document, not on the screen.
    const { pageX, pageY } = (await cdp.send('Page.getLayoutMetrics', {}, sessionId)).cssLayoutViewport
    const hit = await cdp
      .send('DOM.getNodeForLocation', { x: Math.floor(x + pageX), y: Math.floor(y + pageY) }, sessionId)
      .catch(() => undefined)
    if (!hit?.backendNodeId) return undefined
    const inner = await frameAt(cdp, frames, sessionId, hit.backendNodeId)
    if (!inner) return { node: hit.backendNodeId, sessionId }
    // It is an iframe in another process. Search again inside it.
    sessionId = inner.sessionId
    ;({ x, y } = inside(inner.model, { x, y }))
  }
}

type Box = { content: number[]; border: number[]; width?: number; height?: number }

/** A position on the parent's screen → the position inside the iframe, which may be scaled or rotated. */
function inside({ content, border: b, width, height }: Box, p: Spot): Spot {
  const [dx, dy] = [p.x - content[0]!, p.y - content[1]!]
  if (!width || !height) return { x: dx, y: dy }
  // How far one pixel to the right and one pixel down inside the iframe move on the parent's screen.
  const right = [(b[2]! - b[0]!) / width, (b[3]! - b[1]!) / width] as const
  const down = [(b[6]! - b[0]!) / height, (b[7]! - b[1]!) / height] as const
  const area = right[0] * down[1] - right[1] * down[0]
  if (!area) return { x: dx, y: dy }
  return { x: (dx * down[1] - dy * down[0]) / area, y: (dy * right[0] - dx * right[1]) / area }
}

/** If this element is an out-of-process iframe: its session and its box on the parent's screen. */
async function frameAt(cdp: Cdp, frames: Frames, parent: string | undefined, node: number) {
  for (const s of frames.sessions()) {
    if (s === undefined || frames.parent(s) !== parent) continue
    const [top] = await frames.list(s).catch(() => [])
    if (!top) continue
    const owner = await cdp.send('DOM.getFrameOwner', { frameId: top.id }, parent).catch(() => undefined)
    if (owner?.backendNodeId !== node) continue
    const { model } = await cdp.send('DOM.getBoxModel', { backendNodeId: node }, parent)
    return { sessionId: s, model: model as Box }
  }
  return undefined
}
