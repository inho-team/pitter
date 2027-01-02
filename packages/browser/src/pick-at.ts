import type { BrowserPickStep } from '@pitter/protocol'
import type { Cdp } from './cdp.js'
import type { Frames } from './frames.js'
import { elementAt, type Spot } from './hit.js'
import { read, stepElement, type Picked, type Rect } from './pick.js'

/** An element picked on a remote screen. The page is not placed in a window there, so the image is captured here too. */
export type PickedAt = Picked & { image?: string }

/** The element at the tapped spot. The spot is a ratio of the screen (0..1). The page gets no input. */
export async function pickAt(cdp: Cdp, frames: Frames, at: Spot): Promise<PickedAt | undefined> {
  const found = await elementAt(cdp, frames, at)
  return found && shot(cdp, await read(cdp, frames, found))
}

/** Returns an element outside or inside the picked one, with an image. */
export async function stepAt(cdp: Cdp, frames: Frames, step: BrowserPickStep): Promise<PickedAt | undefined> {
  const picked = await stepElement(cdp, frames, step)
  return picked && shot(cdp, picked)
}

/** Captures only what is visible on screen. Does not capture a spot where a secret value shows. */
async function shot(cdp: Cdp, picked: Picked): Promise<PickedAt> {
  if (picked.secret || !picked.rect) return picked
  const image = await capture(cdp, picked.rect).catch(() => '')
  return image ? { ...picked, image } : picked
}

async function capture(cdp: Cdp, r: Rect): Promise<string> {
  const { cssLayoutViewport: view, cssVisualViewport } = await cdp.send('Page.getLayoutMetrics')
  const left = Math.max(0, r.x)
  const top = Math.max(0, r.y)
  const width = Math.min(view.clientWidth, r.x + r.width) - left
  const height = Math.min(view.clientHeight, r.y + r.height) - top
  if (width < 1 || height < 1) return ''
  // The capture area is a position in the document, and if the site is zoomed, it is counted at the zoomed size.
  const zoom: number = cssVisualViewport?.zoom ?? 1
  const clip = {
    x: (view.pageX + left) * zoom,
    y: (view.pageY + top) * zoom,
    width: width * zoom,
    height: height * zoom,
    scale: 1,
  }
  return (await cdp.send('Page.captureScreenshot', { format: 'png', clip })).data ?? ''
}
