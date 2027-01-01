import { digest } from './production.js'
import { lstatSync, mkdtempSync, readFileSync, rmSync } from '../diagnostics/sync-fs.js'
import { dirname, join } from 'node:path'
import * as z from 'zod'
import type { VideoJob, VideoJobCreate } from '@pitter/protocol'
import type { GpuDesktop, Clip } from './gpu-desktop.js'
import { VideoError, type VideoOptions } from './engine-process.js'
import { retakeSource } from './video-cues.js'
import { macVoice, synthesize, type Speak, type Synthesis } from './synthesis.js'

export function prepareMedia(input: VideoJobCreate, options: VideoOptions, jobs: Map<string, VideoJob>) {
  if (input.kind !== 'clip' && input.kind !== 'synthesize') return
  validateDesktop(input, options.gpu)
  if (!input.gpuHost && !options.speak && process.platform !== 'darwin')
    throw new VideoError('video_unavailable', 'Local speech requires macOS.')
  return input.kind === 'synthesize' ? retakeSource(input, jobs) : input
}
export type Media = Synthesis | Clip
const voices = z.enum(['Sohee', 'Ryan', 'Aiden'])
function validateDesktop(input: Media, gpu?: GpuDesktop) {
  if (!input.gpuHost) return
  if (!gpu || input.gpuHost !== gpu.host) throw new VideoError('bad_request', 'Choose the configured GPU desktop.')
  if (
    input.kind === 'synthesize' &&
    (input.rate !== undefined || (!input.retake && !voices.safeParse(input.voice).success))
  )
    throw new VideoError('bad_request', 'Choose Sohee, Ryan or Aiden without a macOS speech rate.')
}
function remoteVoice(gpu: GpuDesktop): Speak {
  return async ({ spoken, voice }, out, signal) => {
    if (spoken.length > 500) throw new Error('GPU speech supports up to 500 characters per sentence.')
    await gpu.run(
      {
        kind: 'speech',
        speaker: voices.parse(voice),
        seed: 60217,
        text: spoken,
        style:
          '한 명의 성인 화자가 부드럽고 또렷한 한국어로 읽습니다. 문장 사이에 짧게 쉬고, 대화에서는 감정을 자연스럽게 표현합니다.',
      },
      out,
      signal,
    )
  }
}
export async function createMedia(
  input: Media,
  gpu: GpuDesktop | undefined,
  local: Speak | undefined,
  ffmpeg: string,
  signal: AbortSignal,
  progress: Parameters<typeof synthesize>[3],
) {
  if (input.kind === 'synthesize')
    return synthesize(input, input.gpuHost ? remoteVoice(gpu!) : (local ?? macVoice(ffmpeg)), signal, progress)
  const { visual, motion, seed, character } = input
  const dir = mkdtempSync(join(dirname(input.episode), 'pitter-clip-'))
  const name = 'clip.mp4',
    out = join(dir, name)
  try {
    await gpu!.run({ kind: 'clip', visual, motion, seed, character }, out, signal)
    signal.throwIfAborted()
    const info = lstatSync(out)
    if (!info.isFile() || info.size > 32 * 1024 * 1024) throw new Error('Invalid GPU output.')
    const data = readFileSync(out)
    if (data.toString('ascii', 4, 8) !== 'ftyp') throw new Error('Expected an MP4 clip.')
    return { out, clipHash: digest(data), outputs: [{ name, bytes: info.size }] }
  } catch (e) {
    rmSync(dir, { recursive: true, force: true })
    throw e
  }
}
