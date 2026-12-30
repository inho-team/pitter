import type { DeviceInput } from '@pitter/protocol'
import { KEY_CODES } from './device-keys.js'
import { DeviceError } from './device-errors.js'
import { localVideo } from './local-ios-video.js'
import { jpegSize } from './mjpeg.js'
import { onJpeg } from './device-frames.js'
import { simulator } from './local-devices.js'
import { reader } from './local-reader.js'
import type { LocalScreen } from './device-session.js'
import { launch, run } from './local-tools.js'

export async function mirrorIos({ s, signal, lost, live }: LocalScreen) {
  const id = s.targetId
  const target = await simulator(id, signal)
  if (target.state !== 'booted' && s.state.state === 'reconnecting') throw new DeviceError('stream_failed')
  if (target.state !== 'booted') await run('xcrun', ['simctl', 'bootstatus', id, '-b'], signal)
  const input = iosControls(id, signal)
  const stream = launch('axe', ['stream-video', '--udid', id, '--fps', '20', '--format', 'raw'], signal)
  const read = reader(stream)
  const gen = s.gen
  const video = localVideo(s, signal)
  const watchdog = setTimeout(() => stream.destroy(new DeviceError('stream_failed')), 15_000)
  watchdog.unref()
  signal.addEventListener('abort', () => clearTimeout(watchdog), { once: true })
  const frame = async () => {
    const jpeg = await read((await read(4)).readUInt32BE())
    signal.throwIfAborted()
    if (!jpegSize(jpeg)) throw new DeviceError('stream_failed')
    watchdog.refresh()
    onJpeg(s, gen, jpeg)
    video(jpeg)
  }
  await frame()
  if (!s.size) throw new DeviceError('stream_failed')
  live(input)
  async function watch() {
    while (!signal.aborted) await frame()
  }
  void watch().catch(lost)
}

function iosControls(id: string, signal: AbortSignal) {
  const axe = (...args: string[]) => run('axe', [...args, '--udid', id], signal)
  let down: { x: number; y: number; at: number } | undefined
  return async (m: DeviceInput) => {
    switch (m.type) {
      case 'touch': {
        if (m.phase === 'begin') down = { x: m.x, y: m.y, at: Date.now() }
        if (!down || m.phase !== 'end') return
        const start = down
        down = undefined
        const display = JSON.parse(await axe('--output', 'json', 'displays')).data.result.activeScreen
        const x = (v: number) => String(Math.min(display.width - 1, Math.round(v * display.width)))
        const y = (v: number) => String(Math.min(display.height - 1, Math.round(v * display.height)))
        const duration = Math.min(5, Math.max(0.05, (Date.now() - start.at) / 1000))
        if (Math.hypot(start.x - m.x, start.y - m.y) < 0.01) {
          await axe('tap', '-x', x(start.x), '-y', y(start.y), ...(duration >= 0.4 ? ['--hold', String(duration)] : []))
        } else {
          await axe(
            'swipe',
            '--start-x',
            x(start.x),
            '--start-y',
            y(start.y),
            '--end-x',
            x(m.x),
            '--end-y',
            y(m.y),
            '--duration',
            String(duration),
          )
        }
        return
      }
      case 'key':
        await axe(...(m.shift ? ['key-combo', '--modifiers', '225', '--key'] : ['key']), String(KEY_CODES[m.key].hid))
        return
      case 'button':
        if (m.name !== 'home' && m.name !== 'lock') throw new DeviceError('input_failed')
        await axe('button', m.name)
        return
      case 'text':
        if (m.paste || /[^ -~]/.test(m.text)) {
          await run('xcrun', ['simctl', 'pbcopy', id], signal, m.text)
          await axe('key-combo', '--modifiers', '227', '--key', '25')
        } else await run('axe', ['type', '--stdin', '--udid', id], signal, m.text)
        return
      case 'rotate':
        await axe('rotate', 'right')
    }
  }
}
