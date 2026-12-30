// Pitter gesture recognition. Earlier Orca port (MIT) documented in packages/core-runtime/PORTS.md.
export type SwipeDirection = 'back' | 'forward'
export type SwipeWheel = { gestureId: number; deltaX: number; deltaY: number; blocked: boolean }
export type SwipeUpdate =
  | { kind: 'progress'; direction: SwipeDirection; progress: number }
  | { kind: 'commit'; direction: SwipeDirection }
  | { kind: 'cancel' }
export const TRIGGER_DISTANCE = 120
let serial = 0

export function readSwipeWheel(value: unknown): SwipeWheel | null {
  if (
    !value ||
    typeof value !== 'object' ||
    !('gestureId' in value && 'blocked' in value && 'deltaX' in value && 'deltaY' in value)
  )
    return null
  const { gestureId, blocked, deltaX, deltaY } = value
  if (
    typeof gestureId !== 'number' ||
    !Number.isSafeInteger(gestureId) ||
    gestureId <= 0 ||
    typeof blocked !== 'boolean'
  )
    return null
  if (typeof deltaX !== 'number' || typeof deltaY !== 'number' || !Number.isFinite(deltaX) || !Number.isFinite(deltaY))
    return null
  return { gestureId, blocked, deltaX, deltaY }
}

export class SwipeGesture {
  private id = 0
  private horizontal = 0
  private vertical = 0
  private sign = 0
  get isDeciding() {
    return this.id !== 0 && !this.sign
  }
  begin() {
    this.horizontal = this.vertical = this.sign = 0
    this.id = ++serial
    return this.id
  }
  private get direction(): SwipeDirection {
    return this.sign > 0 ? 'forward' : 'back'
  }
  record(sample: SwipeWheel): SwipeUpdate | null {
    if (!this.id || sample.gestureId !== this.id) return null
    if (this.isDeciding) {
      if (sample.blocked) {
        this.id = 0
        return null
      }
      this.horizontal += sample.deltaX
      this.vertical += sample.deltaY
      const x = Math.abs(this.horizontal),
        y = Math.abs(this.vertical)
      if (Math.max(x, y) < 12) return null
      if (x < 1.4 * y) {
        this.id = 0
        return null
      }
      this.sign = Math.sign(this.horizontal)
    } else {
      this.horizontal = this.sign * Math.max(0, this.sign * (this.horizontal + sample.deltaX))
    }
    return {
      kind: 'progress',
      direction: this.direction,
      progress: Math.min(2.5, Math.abs(this.horizontal) / TRIGGER_DISTANCE),
    }
  }
  release(): SwipeUpdate | null {
    if (!this.id) return null
    this.id = 0
    if (!this.sign) return null
    return Math.abs(this.horizontal) >= TRIGGER_DISTANCE
      ? { kind: 'commit', direction: this.direction }
      : { kind: 'cancel' }
  }
  end() {
    return this.release()
  }
}
