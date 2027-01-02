import { CLOCK } from './motif-clock.js'
import { motifParameters, type MotifProps } from './motif-params.js'

type Sample = { t: number; props: MotifProps; meta: MotifProps }
const policy =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"

/** Mount only inside an offline capture context. The sandbox alone cannot block self-navigation. */
function mount(parent: HTMLElement, html: string, receive: (data: unknown) => void, sample?: Sample) {
  const frame = document.createElement('iframe')
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.referrerPolicy = 'no-referrer'
  const input = sample ? JSON.stringify(sample).replaceAll('<', '\\u003c') : ''
  const boot = sample
    ? `<script id="motif-input" type="application/json">${input}</script><script>${CLOCK}</script>`
    : ''
  frame.srcdoc = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}">${boot}${html}`
  const listener = (event: MessageEvent) => {
    if (event.origin === 'null' && event.source === frame.contentWindow && frame.contentWindow) receive(event.data)
  }
  window.addEventListener('message', listener)
  parent.append(frame)
  return {
    frame,
    dispose() {
      window.removeEventListener('message', listener)
      frame.remove()
    },
  }
}

/** Render one frame at t milliseconds. Capture after ready, then dispose. */
export function renderMotif(parent: HTMLElement, html: string, sample: Sample) {
  if (!Number.isFinite(sample.t) || sample.t < 0) throw new RangeError('Invalid frame time')
  const ready = Promise.withResolvers<void>()
  const view = mount(
    parent,
    html,
    (data) => {
      if (!data || typeof data !== 'object' || !('type' in data)) return
      if (data.type === 'motifReady') ready.resolve()
      if (data.type === 'motifError') ready.reject(new Error('Could not render the overlay'))
    },
    sample,
  )
  return { ...view, ready: ready.promise }
}

export function mountMotifParameters(
  parent: HTMLElement,
  html: string,
  defaults: MotifProps,
  handlers: Parameters<typeof motifParameters>[1],
) {
  const panel = motifParameters(defaults, handlers)
  const view = mount(parent, html, panel.receive)
  const send = (message: ReturnType<typeof panel.sync>) => view.frame.contentWindow?.postMessage(message, '*')
  let current = defaults
  view.frame.addEventListener('load', () => send(panel.sync(current, 'init')), { once: true })
  return {
    frame: view.frame,
    sync(props: MotifProps) {
      const message = panel.sync(props)
      current = message.props
      send(message)
    },
    dispose() {
      panel.dispose()
      view.dispose()
    },
  }
}
