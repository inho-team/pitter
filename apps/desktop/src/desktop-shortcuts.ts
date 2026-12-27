import { installVoice } from './global-voice.js'
import { installRemoteStop } from './remote-stop.js'

export function installShortcuts(...args: Parameters<typeof installVoice>) {
  const [, ko, remote, window, origin] = args
  if (remote && process.platform === 'win32') installRemoteStop(window, origin, ko)
  if (['darwin', 'win32'].includes(process.platform)) return installVoice(...args)
}
