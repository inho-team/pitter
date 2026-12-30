import { DeviceError } from './device-errors.js'
import { setState, Stale, type Session, type LocalScreen } from './device-session.js'
import { mirrorAndroid } from './local-scrcpy.js'
import { mirrorIos } from './local-ios.js'

export async function startLocal(s: Session, lost: () => void, jarPath?: string) {
  const controller = new AbortController()
  const { signal } = controller
  s.closers.push(() => controller.abort())
  const live: LocalScreen['live'] = (input) => {
    signal.throwIfAborted()
    s.localInput = (message) => {
      const result = s.inputChain.then(() => {
        signal.throwIfAborted()
        return input(message)
      })
      s.inputChain = result.catch(() => {})
      return result
    }
    setState(s, { state: 'live', ...s.size })
  }
  const screen = { s, signal, lost, live }
  try {
    if (s.platform === 'ios') await mirrorIos(screen)
    else await mirrorAndroid(screen, jarPath)
  } catch (e) {
    if (signal.aborted) throw new Stale()
    if (e instanceof DeviceError) throw e
    throw new DeviceError('open_failed')
  }
}
