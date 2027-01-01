import * as z from 'zod'
import { lstatSync, readFileSync } from '../diagnostics/sync-fs.js'
import { basename, dirname, join, resolve } from 'node:path'
import type { VideoJob, VideoCue } from '@pitter/protocol'
import { digest } from './production.js'
import { VideoError } from './engine-process.js'
import { staleTake, type Synthesis } from './synthesis.js'

function read(path: string) {
  const file = lstatSync(path, { throwIfNoEntry: false })
  if (file?.isFile() && file.size <= 16_000_000) return readFileSync(path, 'utf8')
}
const srt = (out: string) => out.replace(/\.mp4$/, '.srt')
const manifest = (audio: string) => join(audio, 'takes.json')

export function recordCues(job: VideoJob, out: string) {
  try {
    const text = read(srt(out))
    if (!text) return
    job.cueHash = digest(text)
    const audio = job.review?.audio
    if (!audio || basename(dirname(resolve(audio))) !== '.pitter-voice') return
    const meta = read(manifest(audio))
    if (meta) {
      job.takeHash = digest(meta)
      const host = z.uuid().safeParse(JSON.parse(meta).gpuHost)
      if (host.success) job.gpuHost = host.data
    }
  } catch {
    /* Optional playback metadata must not invalidate the movie. */
  }
}

function seconds(stamp: string) {
  const [h, m, s, ms] = stamp.split(/[:,]/).map(Number)
  return h! * 3600 + m! * 60 + s! + ms! / 1000
}
function parse(text: string): VideoCue[] {
  const blocks = text.trim().split(/\r?\n\r?\n+/)
  const cues: VideoCue[] = []
  for (const block of blocks) {
    const [n, times, ...lines] = block.split(/\r?\n/)
    const match = times?.match(/^(\d{2,}:[0-5]\d:[0-5]\d,\d{3}) --> (\d{2,}:[0-5]\d:[0-5]\d,\d{3})$/)
    if (!match || Number(n) !== cues.length + 1 || !lines.length) return []
    const start = seconds(match[1]!),
      end = seconds(match[2]!)
    if (!Number.isFinite(end) || end <= start || start < (cues.at(-1)?.start ?? 0)) return []
    cues.push({ start, end, text: lines.join(' ') })
  }
  return cues
}
function takeData(job: VideoJob) {
  const audio = job.review?.audio
  if (!job.takeHash || !audio) return
  const raw = read(manifest(audio))
  if (!raw || digest(raw) !== job.takeHash) return
  return JSON.parse(raw).takes
}
export function reviewCues(job: VideoJob): VideoCue[] {
  if (job.status !== 'done' || !job.out || !job.cueHash) return []
  const raw = read(srt(job.out))
  if (!raw || digest(raw) !== job.cueHash) throw new VideoError('bad_request', 'The subtitles changed. Render again.')
  const cues = parse(raw)
  const takes = takeData(job)
  if (!Array.isArray(takes) || takes.length !== cues.length) return cues
  return cues.map((cue, i) => ({ ...cue, id: takes[i].id, spoken: takes[i].spoken }))
}

export function retakeSource(q: Synthesis, jobs: Map<string, VideoJob>): Synthesis {
  if (!q.retake) return q
  const { line, reviewId } = q.retake
  const job = jobs.get(reviewId)
  const audio = job?.review?.audio
  if (
    !job ||
    job.episode !== q.episode ||
    job.final ||
    !audio ||
    q.rate !== undefined ||
    q.voice !== undefined ||
    !reviewCues(job).some((c) => c.id === line) ||
    staleTake(q.episode, audio)
  )
    throw new VideoError('bad_request', 'Choose a current review with synthesized audio.')
  return { ...q, base: { audio, hash: job.takeHash! } }
}
