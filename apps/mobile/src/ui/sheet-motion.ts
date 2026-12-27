export type Detent = 'content-fit' | 'medium' | 'large'
export function detentHeights(windowHeight: number, top: number, content: number) {
  const large = Math.max(0, windowHeight - top - 8)
  return { large, medium: Math.min(large, windowHeight / 2), 'content-fit': Math.min(large, content) }
}
export function rubberBand(distance: number) {
  'worklet'
  return (64 * distance) / (64 + distance)
}
export function projectedRelease(translationY: number, velocityY: number) {
  'worklet'
  return translationY + velocityY * 0.2
}
export function releaseHeight(start: number, translationY: number, velocityY: number, stops: number[]) {
  'worklet'
  const target = start - projectedRelease(translationY, velocityY)
  const lowest = Math.min(...stops)
  if (target < lowest / 2 || (velocityY > 1200 && start <= lowest && translationY > 8)) return 0
  return stops.reduce((best, h) => (Math.abs(target - h) < Math.abs(target - best) ? h : best))
}
export function canDrag(offset: number, large: boolean, dy: number) {
  'worklet'
  return offset <= 0 && (!large || dy > 0)
}
