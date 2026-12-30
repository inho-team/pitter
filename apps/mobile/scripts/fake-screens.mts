import { spawn } from 'node:child_process'
import { encodeDeviceFrame } from '@pitter/protocol'
import type { DeviceListResponse } from '@pitter/protocol'
import { onJpeg } from '../../../packages/server/src/devices/device-frames.js'
import { setState, type Session } from '../../../packages/server/src/devices/device-session.js'
import { fakeDaemon } from '../../../packages/server/test/fake-daemon.js'

const devices = new Map([
  ['FAKE-0001', 'iPhone Test'],
  ['FAKE-0002', 'iPad Test'],
])
const booted = new Set(['FAKE-0001'])
export async function listLocal(hostId: string): Promise<DeviceListResponse> {
  return {
    devices: [...devices].map(([id, name]) => ({
      hostId,
      id: 'ios:' + id,
      name,
      platform: 'ios',
      state: booted.has(id) ? 'booted' : 'shutdown',
    })),
    ios: { available: true },
    android: { available: false },
  }
}
export async function shutdownLocal(platform: string, id: string) {
  if (platform === 'ios') booted.delete(id)
}
export async function startLocal(s: Session, lost: () => void) {
  if (s.platform !== 'ios' || !devices.has(s.targetId)) throw Error('Unknown test simulator')
  booted.add(s.targetId)
  const gen = s.gen
  s.localInput = async (m) => {
    console.log('device input', m)
    if (m.type === 'rotate') {
      s.rotation = (s.rotation + 90) % 360
      const turn = ([undefined, 90, 180, -90] as const)[s.rotation / 90]
      setState(s, { state: 'live', ...(turn ? { turn } : {}), ...s.size })
    }
  }
  setState(s, { state: 'live', width: 390, height: 844 })
  const ffmpeg = spawn(
    'ffmpeg',
    [
      '-loglevel',
      'error',
      '-re',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=390x844:rate=5',
      '-f',
      'image2pipe',
      '-c:v',
      'mjpeg',
      '-q:v',
      '6',
      '-',
    ],
    { stdio: ['ignore', 'pipe', 'ignore'] },
  )
  let rest = Buffer.alloc(0)

  ffmpeg.stdout.on('data', (chunk: Buffer) => {
    rest = Buffer.concat([rest, chunk])
    // A JPEG ends with FFD9. An FF inside image data is followed by 00, so there is no clash.
    for (let end = rest.indexOf(Buffer.from([0xff, 0xd9])); end >= 0; end = rest.indexOf(Buffer.from([0xff, 0xd9]))) {
      onJpeg(s, gen, rest.subarray(0, end + 2))
      rest = rest.subarray(end + 2)
    }
  })
  ffmpeg.on('error', lost)
  ffmpeg.on('exit', () => {
    if (!s.closed && s.gen === gen) lost()
  })
  s.closers.push(() => {
    ffmpeg.kill()
  })
}
/** When on, screens are view only (no permission to control). */
let viewOnly = false
export function toggleViewOnly() {
  return { viewOnly: (viewOnly = !viewOnly) }
}

// Attach a fake daemon with a screen module to the work PC. The screen is an ffmpeg test pattern, and received input is only logged.
const SCREEN_SIZE = { width: 1280, height: 800 }
/** Cuts an Annex-B stream into single NALs. The remaining tail is joined to the next data. */
const splitNals = (buf: Buffer): { nals: Buffer[]; rest: Buffer } => {
  const starts: number[] = []
  for (let i = 0; i + 3 < buf.length; i++)
    if (buf[i] === 0 && buf[i + 1] === 0 && (buf[i + 2] === 1 || (buf[i + 2] === 0 && buf[i + 3] === 1))) {
      starts.push(i)
      i += 2
    }
  if (starts.length < 2) return { nals: [], rest: buf }
  const nals = starts.slice(0, -1).map((at, i) => buf.subarray(at, starts[i + 1]))
  return { nals, rest: buf.subarray(starts[starts.length - 1]!) }
}
export function startScreenDaemon() {
  return fakeDaemon({
    platform: 'darwin',
    screen: { enabled: true, permission: { screen: true, input: true } },
    onScreen: (socket) => {
      const status = () =>
        socket.send(JSON.stringify({ type: 'status', state: 'live', ...SCREEN_SIZE, canControl: !viewOnly }))
      status()
      const pings = setInterval(() => (socket.ping(), status()), 5000)
      const ffmpeg = spawn(
        'ffmpeg',
        [
          ['-loglevel', 'error', '-re', '-f', 'lavfi'],
          ['-i', `testsrc2=size=${SCREEN_SIZE.width}x${SCREEN_SIZE.height}:rate=15`],
          ['-c:v', 'libx264', '-threads', '1', '-profile:v', 'baseline', '-pix_fmt', 'yuv420p'],
          // One frame must be one NAL so that frames can be sent separately.
          ['-tune', 'zerolatency', '-x264-params', 'keyint=30:sliced-threads=0', '-f', 'h264', '-'],
        ].flat(),
        { stdio: ['ignore', 'pipe', 'ignore'] },
      )
      ffmpeg.once('error', () => socket.close(1011, 'Could not start ffmpeg'))
      let rest: Buffer = Buffer.alloc(0)
      let config: Buffer[] = []
      let frames = 0
      const frame = (kind: 2 | 3 | 4, data: Buffer) =>
        socket.send(encodeDeviceFrame(kind, SCREEN_SIZE.width, SCREEN_SIZE.height, (frames * 1000) / 15, data))
      ffmpeg.stdout.on('data', (chunk: Buffer) => {
        const cut = splitNals(Buffer.concat([rest, chunk]))
        rest = cut.rest
        for (const nal of cut.nals) {
          const type = nal[nal[2] === 1 ? 3 : 4]! & 0x1f
          if (type === 7 || type === 8) {
            config.push(nal)
            if (type === 8) frame(2, Buffer.concat(config.splice(0)))
          } else if (type === 5 || type === 1) {
            frames++
            frame(type === 5 ? 3 : 4, nal)
          }
        }
      })
      socket.on('message', (raw) => {
        const text = String(raw)
        if (!text.includes('"ack"')) console.log(`screen input ${text}`)
      })
      socket.on('close', () => {
        clearInterval(pings)
        ffmpeg.kill()
      })
    },
  })
}
