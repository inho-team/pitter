// Historical Orca (MIT) cursor attribution is in packages/core-runtime/PORTS.md.
import { clamp, samplePath, type CursorPoint } from './path.js'
import { planCursorMotion, Spring, POSITION } from './spring.js'

export type AgentCursor = {
  moveTo(target: CursorPoint, n: number): void
  press(target: CursorPoint): void
  setVisible(visible: boolean): void
  destroy(): void
}
type Options = { onArrived(n: number): void; reducedMotion(): boolean }
function element(layer: HTMLElement, name: string) {
  const el = layer.ownerDocument.createElement('div')
  el.className = name
  layer.append(el)
  return el
}
function translate({ x, y }: CursorPoint) {
  return 'translate3d(' + x + 'px, ' + y + 'px, 0)'
}

export function createAgentCursor(layer: HTMLElement, options: Options): AgentCursor {
  const root = element(layer, 'agent-cursor')
  const glyph = element(root, 'agent-cursor-glyph')
  const ring = element(layer, 'agent-cursor-ring')
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('width', '25')
  svg.setAttribute('height', '28')
  svg.setAttribute('viewBox', '-2 -2 25 28')
  const arrow = document.createElementNS(ns, 'polygon')
  arrow.setAttribute('points', '0,0 2,18 7,14 11,23 15,21 11,12 19,12')
  arrow.setAttribute('stroke-linejoin', 'round')
  arrow.setAttribute('stroke-width', '1.75')
  arrow.setAttribute('fill', 'var(--agent-cursor-fill)')
  arrow.setAttribute('stroke', 'var(--agent-cursor-outline)')
  svg.append(arrow)
  glyph.append(svg)
  glyph.style.transformOrigin = '2px 2px'
  glyph.style.margin = '-2px'
  let point: CursorPoint | undefined
  let frame = 0
  let destroyed = false
  let pulse: Animation | undefined
  function paint(at: CursorPoint, angle = 0) {
    point = at
    root.style.transform = translate(at)
    glyph.style.transform = 'rotate(' + angle + 'deg)'
  }
  function setVisible(show: boolean) {
    glyph.style.opacity = show ? '1' : '0'
    if (!show) {
      point = undefined
      pulse?.cancel()
      cancelAnimationFrame(frame)
    }
  }
  function moveTo(target: CursorPoint, n: number) {
    if (destroyed) return
    cancelAnimationFrame(frame)
    const { clientWidth: width, clientHeight: height } = layer
    if (!Number.isFinite(target.x) || !Number.isFinite(target.y) || !width || !height) return options.onArrived(n)
    const end = { x: clamp(target.x, 0, width), y: clamp(target.y, 0, height) }
    const motion = point && planCursorMotion(point, end, { width, height })
    setVisible(true)
    function finish() {
      paint(end)
      options.onArrived(n)
    }
    if (!motion || options.reducedMotion()) return finish()
    const travel = motion.mode === 'path' ? motion.progress : new Spring(0, POSITION)
    travel.target = 1
    let previous = performance.now()
    const step = (now: number) => {
      if (destroyed) return
      travel.tick(clamp((now - previous) / 1000, 0.001, 0.08))
      previous = now
      if (travel.settled() || options.reducedMotion()) return finish()
      const t = clamp(travel.value, 0, 1)
      const strength = 4 * t * (1 - t)
      if (motion.mode === 'path') {
        const sample = samplePath(motion.path, t)
        paint(sample.point, Math.cos((sample.heading * Math.PI) / 180) * strength * 17)
      } else {
        paint(
          { x: end.x * t + motion.start.x * (1 - t), y: end.y * t + motion.start.y * (1 - t) },
          motion.leanDeg * strength,
        )
      }
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
  }
  return {
    moveTo,
    setVisible,
    press(at) {
      if (destroyed || options.reducedMotion()) return
      pulse?.cancel()
      const anchor = translate(at)
      pulse = ring.animate?.(
        [
          { opacity: 1, transform: anchor + ' scale(.35)' },
          { opacity: 0, transform: anchor + ' scale(2)' },
        ],
        { duration: 440, easing: 'ease-out' },
      )
    },
    destroy() {
      destroyed = true
      setVisible(false)
      root.remove()
      ring.remove()
    },
  }
}
