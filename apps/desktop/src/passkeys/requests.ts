import { randomUUID } from 'node:crypto'
import { isLoopbackHost, type BrowserPage } from '@pitter/protocol'
import type { WebContents, WebFrameMain } from 'electron'
import { PASSKEY_PENDING, PASSKEY_CANCEL } from './channels.js'
type Waiting = NonNullable<BrowserPage['passkey']>
function secure(value?: string) {
  const url = value && URL.parse(value)
  if (
    url &&
    !url.username &&
    !url.password &&
    (url.protocol === 'https:' || (url.protocol === 'http:' && isLoopbackHost(url.hostname)))
  )
    return url
}
export function passkeyUrl(pageUrl: string, from: string) {
  const asking = secure(from),
    page = secure(pageUrl)
  if (!asking) return ''
  return page && page.origin === asking.origin ? page.href : asking.origin
}
export const mayUseKey = (permission: string, origin: string | undefined) => permission === 'hid' && !!secure(origin)
export function isSecurityKey(device: unknown): device is Electron.HIDDevice {
  return (
    !!device &&
    typeof device === 'object' &&
    'collections' in device &&
    Array.isArray(device.collections) &&
    device.collections.some((c) => c?.usagePage === 0xf1d0 && c.usage === 1)
  )
}
export function trackPasskeys(wc: WebContents, tell: (state: Waiting | null) => void) {
  const active = new Map<WebFrameMain, Waiting>()
  let shown: Waiting | undefined
  let wake: ReturnType<typeof setTimeout> | undefined
  let next = 0
  function publish() {
    clearTimeout(wake)
    for (const [frame, item] of active) {
      try {
        if (!frame.isDestroyed() && !frame.detached && frame.origin === item.from) continue
      } catch {
        // The frame went away during the check, so its request is dropped below.
      }
      active.delete(frame)
    }
    const current = active.values().next().value
    if (current !== shown) {
      const delay = next - Date.now()
      if (delay > 0) {
        wake = setTimeout(publish, delay)
        return
      }
      next = Date.now() + 100
      shown = current
      tell(shown ?? null)
    }
    if (active.size) wake = setTimeout(publish, 250)
  }
  function forget() {
    active.clear()
    next = 0
    publish()
  }
  wc.ipc.on(PASSKEY_PENDING, ({ senderFrame }, pending: unknown) => {
    if (!senderFrame || senderFrame.isDestroyed() || typeof pending !== 'boolean') return
    const url = secure(senderFrame.origin)
    if (!url || url.origin !== senderFrame.origin) return
    if (!pending) active.delete(senderFrame)
    else if (!active.has(senderFrame)) active.set(senderFrame, { from: url.origin, id: randomUUID() })
    publish()
  })
  wc.on('did-frame-navigate', (_e, _url, _code, _text, main, processId, routingId) => {
    if (main) return forget()
    for (const frame of active.keys())
      if (frame.isDestroyed() || (frame.processId === processId && frame.routingId === routingId)) active.delete(frame)
    publish()
  })
  wc.on('destroyed', () => {
    clearTimeout(wake)
    active.clear()
    shown = undefined
  })
  return {
    forget,
    get waiting() {
      return shown
    },
    cancel() {
      for (const frame of active.keys()) {
        try {
          if (!frame.isDestroyed()) frame.send(PASSKEY_CANCEL)
        } catch {
          // A frame that is already gone has nothing to cancel.
        }
      }
      forget()
    },
  }
}
export type Passkeys = ReturnType<typeof trackPasskeys>
