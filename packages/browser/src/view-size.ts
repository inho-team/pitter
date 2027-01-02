import type { Cdp } from './cdp.js'
import type { Frames } from './frames.js'

const WORLD = 'krill'

/** Opens a world in this frame that does not mix with the page's code. */
export const world = async (cdp: Cdp, frameId: string, sessionId: string | undefined): Promise<number> =>
  (await cdp.send('Page.createIsolatedWorld', { frameId, worldName: WORLD }, sessionId)).executionContextId

/** The largest width a scroll bar can take (it gets wider in CSS pixels when the site is zoomed out). */
const BAR = 64
/**
 * The size of the page shown on screen. getLayoutMetrics leaves out the scroll bars, but the window and the phone draw them too.
 * When emulating a phone size, innerWidth may be the zoomed-out width, so add the difference only when it is about the size of a bar.
 */
export async function viewSize(cdp: Cdp, frames: Frames): Promise<{ width: number; height: number }> {
  const { clientWidth, clientHeight } = (await cdp.send('Page.getLayoutMetrics')).cssLayoutViewport
  const [w, h] = await innerSize(cdp, frames).catch(() => [])
  const full = (all: unknown, client: number) =>
    typeof all === 'number' && all > client && all - client <= BAR ? all : client
  return { width: full(w, clientWidth), height: full(h, clientHeight) }
}

/** Reads in a world that does not mix with the page's code. */
async function innerSize(cdp: Cdp, frames: Frames): Promise<unknown[]> {
  const [top] = await frames.list(undefined)
  if (!top) return []
  const contextId = await world(cdp, top.id, undefined)
  const { result } = await cdp.send('Runtime.callFunctionOn', {
    functionDeclaration: 'function () { return [innerWidth, innerHeight] }',
    executionContextId: contextId,
    returnByValue: true,
  })
  return Array.isArray(result?.value) ? result.value : []
}
