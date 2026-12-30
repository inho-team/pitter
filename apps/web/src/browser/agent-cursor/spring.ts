// Historical Orca (MIT) cursor attribution is in packages/core-runtime/PORTS.md.
import { planCursorPath, type CursorPath, type CursorPoint, type CursorBounds } from './path.js'
export type SpringConfig = { response: number; damping: number }
export const VISIBILITY = { response: 0.42, damping: 0.86 }
export const POSITION = { response: 0.19, damping: 0.9 }
export const HEADING = { response: 0.12, damping: 0.9 }
export const STRETCH = { response: 0.2, damping: 0.85 }
export const PROGRESS_DAMPING = 0.9
export const LEAN = { response: 0.055, damping: 0.82 }
export const SQUASH_SPRING = { response: 0.12, damping: 0.86 }

export class Spring {
  velocity = 0
  target: number
  value: number
  config: SpringConfig
  constructor(value: number, config: SpringConfig) {
    this.target = this.value = value
    this.config = config
  }
  snap(value: number) {
    this.target = this.value = value
    this.velocity = 0
  }
  aimAngle(degrees: number) {
    this.target = degrees + 360 * Math.round((this.value - degrees) / 360)
  }
  tick(dt: number) {
    if (dt <= 0) return
    const omega = (2 * Math.PI) / Math.max(0.01, this.config.response)
    const steps = Math.ceil(Math.min(0.25, dt) * omega * 6)
    const h = Math.min(0.25, dt) / steps
    for (let i = 0; i < steps; i++) {
      const acceleration = omega * (omega * (this.target - this.value) - 2 * this.config.damping * this.velocity)
      this.velocity += h * acceleration
      this.value += h * this.velocity
    }
    if (this.settled()) this.snap(this.target)
  }
  settled() {
    return Math.abs(this.target - this.value) < 0.001 && Math.abs(this.velocity) < 0.01
  }
}
export type CursorMotion =
  | { mode: 'path'; path: CursorPath; end: CursorPoint; progress: Spring; position: SpringConfig }
  | { mode: 'scoot'; start: CursorPoint; end: CursorPoint; axisDeg: number; leanDeg: number }
export function planCursorMotion(from: CursorPoint, to: CursorPoint, bounds: CursorBounds): CursorMotion | null {
  const dx = to.x - from.x,
    dy = to.y - from.y
  const distance = Math.hypot(dx, dy)
  if (distance < 0.5) return null
  if (distance < 64)
    return { mode: 'scoot', start: from, end: to, axisDeg: (Math.atan2(dy, dx) * 180) / Math.PI, leanDeg: dx * 0.24 }
  const { path, response } = planCursorPath(from, to, bounds)
  const progress = new Spring(0, { response, damping: PROGRESS_DAMPING })
  progress.target = 1
  return { mode: 'path', path, end: to, progress, position: POSITION }
}
