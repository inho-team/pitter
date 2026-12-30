import { setState, Stale, type Session } from './device-session.js'
/** How long to keep trying to reattach after a disconnect (ms). */
export const RECONNECT_LIMIT_MS = 30_000
const RECONNECT_FIRST_MS = 500
const RECONNECT_MAX_STEP_MS = 5_000

export function reconnectScreen(
  s: Session,
  start: () => Promise<void>,
  teardown: () => void,
  log: (line: string) => void,
) {
  log(`device screen reconnecting: ${s.platform}`)
  setState(s, { state: 'reconnecting' })
  clearTimeout(s.limitTimer)
  clearTimeout(s.retryTimer)
  const deadline = Date.now() + RECONNECT_LIMIT_MS
  s.limitTimer = setTimeout(() => {
    s.limitTimer = undefined
    if (s.closed || s.state.state !== 'reconnecting') return
    clearTimeout(s.retryTimer)
    teardown()
    setState(s, { state: 'disconnected' })
  }, RECONNECT_LIMIT_MS)
  s.limitTimer.unref?.()
  let step = 0
  const attempt = async () => {
    s.retryTimer = undefined
    if (s.closed || s.state.state !== 'reconnecting') return
    try {
      const gen = s.gen
      await start()
      if (gen !== s.gen) return
      clearTimeout(s.limitTimer)
      s.limitTimer = undefined
    } catch (e) {
      if (e instanceof Stale || s.closed || s.state.state !== 'reconnecting') return
      teardown()
      const delay = Math.min(1000 * 2 ** step++, RECONNECT_MAX_STEP_MS)
      if (Date.now() + delay >= deadline) return
      clearTimeout(s.retryTimer)
      s.retryTimer = setTimeout(() => void attempt(), delay)
      s.retryTimer.unref?.()
    }
  }
  clearTimeout(s.retryTimer)
  s.retryTimer = setTimeout(() => void attempt(), RECONNECT_FIRST_MS)
  s.retryTimer.unref?.()
}
