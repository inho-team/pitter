import { spawn } from 'node:child_process'
import { encodeDeviceFrame } from '@pitter/protocol'
import type { OrcaDeps } from '../../../packages/server/src/orca/orca-deps.js'
import { deviceFakes, fakeServeSim } from '../../../packages/server/test/device-fakes.js'
import { fakeDaemon } from '../../../packages/server/test/fake-daemon.js'

// Imitates a simulator. The screen is an ffmpeg test pattern (JPEG), and received input is only logged.
export async function attachSimulator(deps: OrcaDeps) {
  const devs = deviceFakes()
  const sim = await fakeServeSim()
  devs.state.devices = [
    { backend: 'ios', id: 'FAKE-0001', name: 'iPhone Test', state: 'Booted' },
    { backend: 'ios', id: 'FAKE-0002', name: 'iPad Test', state: 'Shutdown' },
  ]
  devs.state.openPort = sim.openPort
  devs.state.attach = async (p) => sim.attach(p.device)
  Object.assign(deps, devs.deps)
  // On rotation, only the direction is reported, like the real serve-sim. The image still arrives in portrait.
  const { emulator } = deps
  deps.emulator = {
    ...emulator,
    rotate: async (conn, device, orientation) => {
      await emulator.rotate(conn, device, orientation)
      sim.turn((sim.ctl.orientation = orientation))
    },
  }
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
    { stdio: ['ignore', 'pipe', 'inherit'] },
  )
  let rest = Buffer.alloc(0)
  let seen = { inputs: 0, calls: 0 }
  ffmpeg.stdout.on('data', (chunk: Buffer) => {
    rest = Buffer.concat([rest, chunk])
    // A JPEG ends with FFD9. An FF inside image data is followed by 00, so there is no clash.
    for (let end = rest.indexOf(Buffer.from([0xff, 0xd9])); end >= 0; end = rest.indexOf(Buffer.from([0xff, 0xd9]))) {
      void sim.push(rest.subarray(0, end + 2))
      rest = rest.subarray(end + 2)
    }
    for (const b of sim.inputs.slice(seen.inputs)) console.log('device input', b.toString('hex').slice(0, 60))
    for (const c of devs.calls.slice(seen.calls))
      if (['type', 'button', 'rotate'].includes(c.method))
        console.log('device input', c.method, JSON.stringify(c.args.slice(1)))
    seen = { inputs: sim.inputs.length, calls: devs.calls.length }
  })
  process.on('exit', () => ffmpeg.kill())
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
        { stdio: ['ignore', 'pipe', 'inherit'] },
      )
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
