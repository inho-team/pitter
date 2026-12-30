// Pitter page indicator. Historical Orca design (MIT) recorded in packages/core-runtime/PORTS.md.
import type { IpcRenderer } from 'electron'
import { SWIPE_SHOW } from './channels.js'
function badge(back: boolean) {
  const host = document.createElement('pitter-swipe')
  host.setAttribute('aria-hidden', 'true')
  host.style.cssText =
    'all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important'
  const dot = document.createElement('div')
  dot.style.cssText =
    'position:absolute;top:calc(50% - 20px);border-radius:50%;width:40px;text-align:center;font:600 24px/40px system-ui;box-shadow:0 1px 9px #0004'
  dot.style[back ? 'left' : 'right'] = '0px'
  dot.textContent = back ? '←' : '→'
  host.attachShadow({ mode: 'closed' }).append(dot)
  document.documentElement.append(host)
  return { host, dot, back }
}
export function drawSwipeArrow(ipc: Pick<IpcRenderer, 'on'>) {
  let active: ReturnType<typeof badge> | undefined
  let timer: number | undefined
  ipc.on(SWIPE_SHOW, (_, value) => {
    window.clearTimeout(timer)
    if (!value) {
      if (!active) return
      active.dot.style.opacity = '0'
      timer = window.setTimeout(() => {
        active?.host.remove()
        active = undefined
      }, 160)
      return
    }
    const back = value.direction === 'back'
    if (!active?.host.isConnected || active.back !== back) {
      active?.host.remove()
      active = badge(back)
    }
    const progress = Math.max(0, Math.min(1, value.progress))
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    const style = active.dot.style
    style.opacity = String(0.25 + 0.75 * progress)
    style.background = progress === 1 ? '#275fd7' : '#fff'
    style.color = progress === 1 ? 'white' : '#233148'
    style.transition = reduced ? 'none' : 'opacity 130ms,transform 60ms'
    style.transform = 'translateX(' + (back ? 1 : -1) * (reduced ? 12 : progress * 52 - 36) + 'px)'
  })
}
