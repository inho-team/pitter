import type { ChildProcess } from 'node:child_process'
import type { VideoJob } from '@pitter/protocol'
import type { Speak } from './synthesis.js'
import type { Store } from '../storage/store.js'

/** Why a video command could not be accepted. status is the HTTP status. */
export class VideoError extends Error {
  constructor(
    readonly code: 'bad_request' | 'not_found' | 'video_unavailable' | 'conflict',
    message: string,
    /** The engine's exit code (when the engine refused). */
    readonly exit?: number | null,
  ) {
    super(message)
  }
  get status(): 400 | 404 {
    return this.code === 'not_found' ? 404 : 400
  }
}

/** The part of the started engine that the service uses (replaced with a fake in tests). */
export type EngineChild = Pick<ChildProcess, 'stdout' | 'stderr' | 'kill' | 'once' | 'exitCode' | 'signalCode'>
export type EngineSpawn = (bin: string, args: string[], env: NodeJS.ProcessEnv) => EngineChild

export type VideoOptions = {
  store: Pick<Store, 'videoJobs'>
  /** vengine executable. Without it, video features are unavailable. */
  engine: string | undefined
  /** Folder where the user keeps theme files (`<channel>.toml`). */
  themesDir: string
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
    child.stdout?.on('data', (d: string) => (out += d))
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (d: string) => (err += d))
    child.once('error', (e: Error) => settle(() => reject(new VideoError('video_unavailable', e.message))))
    // exit may fire before all output has arrived. Wait for close so long JSON is not cut.
    child.once('close', (code: number | null) =>
      settle(() => resolve({ code, out, err: err.trim().slice(-MESSAGE_MAX) })),
    )
  })
}

export function requireTools(s: import('@pitter/protocol').VideoStatus, split: boolean) {
  if (!s.engine) throw new VideoError('video_unavailable', 'This app has no video engine.')
  if (!s.ffmpeg) throw new VideoError('video_unavailable', 'ffmpeg is missing. Install FFmpeg and add it to PATH.')
  if (split && !s.whisper)
    throw new VideoError('video_unavailable', 'whisper-cli is missing. Install whisper.cpp and add it to PATH.')
  if (split && !s.uv) throw new VideoError('video_unavailable', 'uv is missing. Install uv and add it to PATH.')
}
