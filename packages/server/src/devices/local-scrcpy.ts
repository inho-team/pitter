import { readFileSync } from '../diagnostics/sync-fs.js'
import { SCRCPY_JAR_SHA256 } from './scrcpy-asset.js'
import { createHash, randomInt } from 'node:crypto'
import type { Duplex } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import type { DeviceInput } from '@pitter/protocol'
import { ANDROID_BUTTON, KEY_CODES } from './device-keys.js'
import { DeviceError } from './device-errors.js'
import { pushH264, resize } from './device-frames.js'
import { androidSerial } from './local-devices.js'
import { pictureSize } from './local-h264.js'
import { reader } from './local-reader.js'
import type { LocalScreen } from './device-session.js'
import { dial, launch, run } from './local-tools.js'

// scrcpy 2.4, H.264 video and control, no audio or device-name preamble.
export async function mirrorAndroid(screen: LocalScreen, jar?: string) {
  const { s, signal, lost, live } = screen
  if (!jar || createHash('sha256').update(readFileSync(jar)).digest('hex') !== SCRCPY_JAR_SHA256)
    throw new DeviceError('stream_unsupported')
  const { serial, physical } = await androidSerial(s.targetId, signal)
  s.physical = physical
  const adb = ['-s', serial]
  const token = randomInt(1, 0x80000000).toString(16).padStart(8, '0')
  const remote = '/data/local/tmp/pitter-' + token + '.jar'
  signal.addEventListener(
    'abort',
    () => {
      void run('adb', [...adb, 'shell', 'rm', '-f', remote]).catch(() => {})
    },
    { once: true },
  )
  await run('adb', [...adb, 'push', jar, remote], signal)
  signal.throwIfAborted()
  // Wait for the assigned port even on cancellation, so we can remove this forward.
  const port = Number((await run('adb', [...adb, 'forward', 'tcp:0', 'localabstract:scrcpy_' + token])).trim())
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new DeviceError('stream_failed')
  const release = () => void run('adb', [...adb, 'forward', '--remove', 'tcp:' + port]).catch(() => {})
  if (signal.aborted) {
    release()
    throw new DeviceError('stream_failed')
  }
  signal.addEventListener('abort', release, { once: true })
  const proc = launch(
    'adb',
    [
      ...adb,
      'shell',
      'CLASSPATH=' + remote,
      'app_process',
      '/',
      'com.genymobile.scrcpy.Server',
      '2.4',
      'scid=' + token,
      'tunnel_forward=true',
      'audio=false',
      'send_device_meta=false',
      'video_bit_rate=4000000',
      'max_size=' + (s.phone ? 1024 : 1600),
    ],
    signal,
  )
  proc.resume()
  const timed = setTimeout(lost, 15_000)
  proc.once('close', lost)
  try {
    const read = await openVideo(port, signal)
    const control = await dial(port, signal)
    signal.addEventListener('abort', () => control.destroy(), { once: true })
    const meta = await read(12)
    if (meta.toString('ascii', 0, 4) !== 'h264') throw new DeviceError('stream_unsupported')
    const width = meta.readUInt32BE(4),
      height = meta.readUInt32BE(8)
    if (!width || !height || width > 65535 || height > 65535) throw new DeviceError('stream_failed')
    resize(s, { width, height })
    live((m) => send(screen, control, m, serial))
    void videoPackets(screen, read).catch(lost)
    void clipboard(screen, reader(control)).catch(lost)
  } finally {
    clearTimeout(timed)
  }
}

async function openVideo(port: number, signal: AbortSignal) {
  // ADB accepts the connection before the Android process is listening.
  while (!signal.aborted) {
    const video = await dial(port, signal)
    const read = reader(video)
    try {
      if ((await read(1))[0] === 0) {
        signal.addEventListener('abort', () => video.destroy(), { once: true })
        return read
      }
    } catch {
      signal.throwIfAborted()
    }
    video.destroy()
    await sleep(75, undefined, { signal })
  }
  throw new DeviceError('stream_failed')
}

async function videoPackets({ signal, s }: LocalScreen, read: ReturnType<typeof reader>) {
  while (!signal.aborted) {
    const header = await read(12)
    const stamp = header.readBigUInt64BE()
    const payload = await read(header.readUInt32BE(8))
    signal.throwIfAborted()
    const kind = stamp >> 63n ? 'config' : stamp >> 62n ? 'key' : 'delta'
    if (kind === 'config') {
      const size = pictureSize(payload)
      if (size) resize(s, size)
    }
    pushH264(s, kind, s.size!, Number(stamp & ((1n << 62n) - 1n)) / 1000, payload)
  }
}

async function clipboard({ signal, s }: LocalScreen, read: ReturnType<typeof reader>) {
  while (!signal.aborted) {
    const tag = (await read(1))[0]
    if (tag === 1) {
      await read(8)
      continue
    }
    if (tag !== 0) throw new DeviceError('stream_failed')
    const text = (await read((await read(4)).readUInt32BE())).toString()
    signal.throwIfAborted()
    for (const q of s.viewers) q.v.copied?.(text)
  }
}

function key(code: number, shift = false) {
  const pair = Buffer.alloc(28)
  pair[15] = 1
  for (const i of [0, 14]) {
    pair.writeUInt32BE(code, i + 2)
    if (shift) pair.writeUInt32BE(1, i + 10)
  }
  return pair
}

function touch(m: Extract<DeviceInput, { type: 'touch' }>, size: { width: number; height: number }) {
  const data = Buffer.alloc(32)
  data[0] = 2
  data[1] = m.phase === 'begin' ? 0 : m.phase === 'end' ? 1 : 2
  data.writeBigInt64BE(-2n, 2)
  data.writeUInt32BE(Math.min(size.width - 1, Math.floor(size.width * m.x)), 10)
  data.writeUInt32BE(Math.min(size.height - 1, Math.floor(size.height * m.y)), 14)
  data.writeUInt16BE(size.width, 18)
  data.writeUInt16BE(size.height, 20)
  if (m.phase !== 'end') data.writeUInt16BE(65535, 22)
  return data
}

function textPacket(m: Extract<DeviceInput, { type: 'text' }>) {
  const text = Buffer.from(m.text)
  const paste = m.paste || text.length > 300 || /[^ -~]/.test(m.text)
  const prefix = Buffer.alloc(paste ? 14 : 5)
  prefix[0] = paste ? 9 : 1
  if (paste) prefix[9] = 1
  prefix.writeUInt32BE(text.length, prefix.length - 4)
  return Buffer.concat([prefix, text])
}

async function send({ s, signal }: LocalScreen, control: Duplex, m: DeviceInput, serial: string) {
  if (control.destroyed || control.writableLength > 1024 * 1024) throw new DeviceError('input_failed')
  switch (m.type) {
    case 'touch':
      control.write(touch(m, s.size!))
      break
    case 'button':
      control.write(key(ANDROID_BUTTON[m.name]))
      break
    case 'key':
      control.write(key(KEY_CODES[m.key].android, m.shift))
      break
    case 'text':
      control.write(textPacket(m))
      break
    case 'rotate': {
      const set = (k: string, n: number) =>
        run('adb', ['-s', serial, 'shell', 'settings', 'put', 'system', k, String(n)], signal)
      await set('accelerometer_rotation', 0)
      s.rotation = (s.rotation + 1) % 4
      await set('user_rotation', s.rotation)
    }
  }
}
