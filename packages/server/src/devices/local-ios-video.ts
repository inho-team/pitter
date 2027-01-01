import { spawn } from 'node:child_process'
import { existsSync } from '../diagnostics/sync-fs.js'
import { pushH264 } from './device-frames.js'
import type { Session } from './device-session.js'

const delimiter = Buffer.from([0, 0, 0, 1, 9])
const prefix = Buffer.from([0, 0, 1])

// The encoder emits one access-unit delimiter per picture. Pipe reads can split
// the delimiter, a NAL unit, or a whole group of pictures anywhere.
export function accessUnits(emit: (kind: 'config' | 'key' | 'delta', bytes: Buffer) => void) {
  let pending = Buffer.alloc(0)
  function picture(data: Buffer) {
    const config: Buffer[] = []
    const slices: Buffer[] = []
    let key = false
    for (let pos = data.indexOf(prefix); pos >= 0;) {
      const next = data.indexOf(prefix, pos + 3)
      const type = data[pos + 3]! & 31
      const nal = data.subarray(pos, next < 0 ? data.length : next)
      if (type === 7 || type === 8) config.push(nal)
      if (type === 5 || type === 1) {
        key ||= type === 5
        slices.push(nal)
      }
      pos = next
    }
    if (config.length) emit('config', Buffer.concat(config))
    if (slices.length) emit(key ? 'key' : 'delta', Buffer.concat(slices))
  }
  return (chunk: Buffer) => {
    let start = Math.max(1, pending.length - delimiter.length + 1)
    pending = Buffer.concat([pending, chunk])
    for (let end = pending.indexOf(delimiter, start); end >= 0; end = pending.indexOf(delimiter, start)) {
      picture(pending.subarray(0, end))
      pending = pending.subarray(end)
      start = 1
    }
    if (pending.length > 16 * 1024 * 1024) throw new Error('Invalid video stream')
  }
}

function encoder(signal: AbortSignal, emit: Parameters<typeof accessUnits>[0], fail: () => void) {
  const ffmpeg = ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg'].find((p) => existsSync(p)) ?? 'ffmpeg'
  const child = spawn(
    ffmpeg,
    [
      '-nostdin',
      '-loglevel',
      'error',
      '-probesize',
      '32',
      '-analyzeduration',
      '0',
      '-f',
      'mjpeg',
      '-framerate',
      '20',
      '-i',
      'pipe:0',
      '-vf',
      'pad=ceil(iw/2)*2:ceil(ih/2)*2',
      '-pix_fmt',
      'yuv420p',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-tune',
      'zerolatency',
      '-threads',
      '2',
      '-x264-params',
      'aud=1:repeat-headers=1:keyint=20:scenecut=0',
      '-flush_packets',
      '1',
      '-f',
      'h264',
      'pipe:1',
    ],
    { signal, stdio: ['pipe', 'pipe', 'ignore'] },
  )
  const parse = accessUnits(emit)
  child.stdout.on('data', (chunk: Buffer) => {
    if (signal.aborted) return
    try {
      parse(chunk)
    } catch {
      fail()
    }
  })
  child.stdout.on('error', fail)
  child.stdin.on('error', fail)
  child.on('error', fail)
  child.once('close', fail)
  return (jpeg: Buffer) => {
    if (!child.stdin.destroyed && !child.stdin.writableNeedDrain) child.stdin.write(jpeg)
  }
}

export function localVideo(s: Session, signal: AbortSignal) {
  let current: AbortController | undefined
  let send: ((jpeg: Buffer) => void) | undefined
  let enabled = true
  let timer: ReturnType<typeof setTimeout> | undefined
  let size = s.size
  let pts = 0
  function stop() {
    const old = current
    current = undefined
    old?.abort()
    clearTimeout(timer)
    send = undefined
    s.config = undefined
    s.gop = []
    s.gopBroken = false
    for (const q of s.viewers)
      if (!q.jpeg) {
        q.queue = []
        q.dropping = false
      }
  }
  signal.addEventListener('abort', stop, { once: true })
  s.localVideo = { refresh: stop }
  return (jpeg: Buffer) => {
    if (!enabled || signal.aborted) return
    const wanted = [...s.viewers].some((q) => !q.jpeg)
    if (size !== s.size || !wanted) {
      size = s.size
      if (current) stop()
      if (!wanted) return
    }
    if (!send) {
      const owner = new AbortController()
      current = owner
      const fail = () => {
        if (current !== owner) return
        enabled = false
        stop()
      }
      const stalled = () => {
        clearTimeout(timer)
        timer = setTimeout(fail, 3000)
        timer.unref()
      }
      stalled()
      send = encoder(
        owner.signal,
        (kind, data) => {
          if (current !== owner || !size) return
          stalled()
          pts = Math.max(Date.now(), pts + 0.1)
          pushH264(s, kind, size, pts, data)
        },
        fail,
      )
    }
    send(jpeg)
  }
}
