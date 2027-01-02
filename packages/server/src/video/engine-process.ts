import { isAbsolute } from 'node:path'
import type { ChildProcess } from 'node:child_process'
import type { VideoJob } from '@pitter/protocol'
import type { Speak } from './synthesis.js'
import type { Store } from '../storage/store.js'

import { VideoError } from './video-error.js'
export { VideoError } from './video-error.js'

/** The part of the started engine that the service uses (replaced with a fake in tests). */
export type EngineChild = Pick<ChildProcess, 'stdout' | 'stderr' | 'kill' | 'once' | 'exitCode' | 'signalCode'>
export type EngineSpawn = (bin: string, args: string[], env: NodeJS.ProcessEnv) => EngineChild

export type VideoOptions = {
  store: Pick<Store, 'videoJobs'>
  /** vengine executable. Without it, video features are unavailable. */
  engine: string | undefined
  /** Folder where the user keeps theme files (`<channel>.toml`). */
  themesDir: string
  studioDir?: string
  log: (line: string) => void
  /** Finds the session that called the command. undefined if not known yet; once known, the caller calls refresh. */
  session?: (me: string) => VideoJob['session']
  pipeline?: import('./production.js').Pipeline
  gpu?: import('./gpu-desktop.js').GpuDesktop
  speak?: Speak
  spawn?: EngineSpawn
  /** PATH folders searched for required tools (for tests). */
  searchPath?: string[]
  now?: () => number
  newId?: () => string
  /** Time limit for short commands (ms). */
  quickMs?: number
  /** From SIGTERM to SIGKILL (ms). */
  killMs?: number
  /** Lifetime of output addresses (ms). */
  linkMs?: number
}

export const MESSAGE_MAX = 4000
/**
 * Most characters of standard output kept from one short command. The largest real answers stay far below it: a
 * timeline has about 620 characters per sentence, and a 34-part Sculta model reports 0.3 million. That report grows with
 * the square of the parts, so the limit leaves room for about 500 parts that all touch each other.
 */
export const QUICK_OUT_MAX = 64 * 1024 * 1024

/** Collects text in pieces and returns what `all.trim().slice(-max)` would, without keeping the rest. */
export function trimmedTail(max: number): (piece: string) => string {
  let tail = ''
  // White space after the tail. It counts only if more text follows.
  let gap = ''
  return (piece) => {
    const all = tail ? tail + gap + piece : piece.trimStart()
    const text = all.trimEnd()
    gap = all.slice(text.length).slice(-max)
    return (tail = text.slice(-max))
  }
}

export function runQuick(
  bin: string,
  args: string[],
  late: string,
  spawnEngine: EngineSpawn,
  env: NodeJS.ProcessEnv,
  kill: (child: EngineChild) => void,
  quickMs?: number,
): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((resolve, reject) => {
    const child = spawnEngine(bin, args, env)
    let out = ''
    let err = ''
    const keepErr = trimmedTail(MESSAGE_MAX)
    let done = false
    const timeoutMs = quickMs ?? (args[0] === 'frame' ? 10 * 60_000 : 60_000)
    const timer = setTimeout(() => {
      kill(child)
      settle(() => reject(new VideoError('bad_request', late)))
    }, timeoutMs)
    const settle = (fn: () => void) => {
      if (done) return
      done = true
      clearTimeout(timer)
      fn()
    }
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (d: string) => {
      // After the end, keep reading so that the process is not blocked on a full pipe, but drop the text.
      if (done) return
      if (out.length + d.length <= QUICK_OUT_MAX) {
        out += d
        return
      }
      // A cut answer must not be read as a whole one, so there is no result.
      out = ''
      kill(child)
      settle(() =>
        reject(new VideoError('bad_request', 'The result was too large to read. Make the file smaller and try again.')),
      )
    })
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (d: string) => {
      if (!done) err = keepErr(d)
    })
    child.once('error', (e: Error) => settle(() => reject(new VideoError('video_unavailable', e.message))))
    // exit may fire before all output has arrived. Wait for close so long JSON is not cut.
    child.once('close', (code: number | null) => settle(() => resolve({ code, out, err })))
  })
}

export function requireTools(s: import('@pitter/protocol').VideoStatus, split: boolean) {
  if (!s.engine) throw new VideoError('video_unavailable', 'This app has no video engine.')
  if (!s.ffmpeg) throw new VideoError('video_unavailable', 'ffmpeg is missing. Install FFmpeg and add it to PATH.')
  if (split && !s.whisper)
    throw new VideoError('video_unavailable', 'whisper-cli is missing. Install whisper.cpp and add it to PATH.')
  if (split && !s.uv) throw new VideoError('video_unavailable', 'uv is missing. Install uv and add it to PATH.')
}

export function absolutePath(p: string, what: string): string {
  if (!isAbsolute(p)) throw new VideoError('bad_request', `The ${what} path must be absolute: ${p}`)
  return p
}
