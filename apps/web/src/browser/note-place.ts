// Historical Orca (MIT) geometry attribution is retained in packages/core-runtime/PORTS.md.
import type { PickedBox } from '@pitter/protocol'
type Size = { width: number; height: number }
export function contain(image: Size, area: Size): PickedBox {
  if (!(image.width > 0 && image.height > 0)) return { x: 0, y: 0, ...area }
  const scale = Math.min(area.width / image.width, area.height / image.height)
  const width = image.width * scale,
    height = image.height * scale
  return { width, height, x: (area.width - width) / 2, y: (area.height - height) / 2 }
}
export function placeCard(target: PickedBox, card: Size, area: Size) {
  const inset = 12,
    gap = 10
  const right = area.width - card.width - inset,
    bottom = area.height - card.height - inset
  const middleX = target.x + (target.width - card.width) / 2
  const middleY = target.y + (target.height - card.height) / 2
  const below = target.y + target.height + gap,
    above = target.y - card.height - gap
  const after = target.x + target.width + gap,
    before = target.x - card.width - gap
  const fit = (position: number, max: number) => Math.max(0, Math.min(Math.max(inset, position), max))
  if (below <= bottom || above >= inset) return { left: fit(middleX, right), top: below <= bottom ? below : above }
  if (after <= right || before >= inset) return { left: after <= right ? after : before, top: fit(middleY, bottom) }
  return { left: fit(middleX, right), top: fit(below, bottom) }
}
