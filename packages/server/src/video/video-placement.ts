import { validateEpisode, projectPath } from './project-path.js'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import * as z from 'zod'
import type {
  VideoClipTimeline,
  VideoEdit,
  VideoJob,
  VideoPlacementRequest,
  VideoTimelineRequest,
} from '@pitter/protocol'
import { VideoError, type VideoService } from './video.js'
import { digest } from './production.js'
import { staleTake } from './synthesis.js'

const source = z.looseObject({
  base_dir: z.string().optional(),
  audio_dir: z.string().optional(),
  format: z.looseObject({ fps: z.number().positive() }),
  lines: z.array(z.looseObject({ id: z.string().regex(/^[\w-]{1,80}$/), narration: z.string() })).min(1),
  scenes: z.array(z.looseObject({ kind: z.string(), lines: z.array(z.string()).optional() })).min(1),
})
function fail(message: string): never {
  throw new VideoError('bad_request', message)
}
async function probe(path: string, tool?: string) {
  if (!tool) fail('Install ffprobe to measure the clip.')
  const { stdout } = await promisify(execFile)(
    tool,
    [
      '-v',
      'error',
      '-protocol_whitelist',
      'file',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=duration',
      '-of',
      'csv=p=0',
      path,
    ],
    { timeout: 15000, windowsHide: true },
  )
  return Number(stdout.trim())
}
async function optional(path: string, limit: number) {
  const info = await lstat(path).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== 'ENOENT') throw e
  })
  if (!info) return
  if (!info.isFile() || info.size > limit) fail('Expected a regular file of the supported size: ' + basename(path))
  return readFile(path)
}
async function sentences(lines: { id: string }[], dir: string, target?: string) {
  const hashes = []
  for (const file of [...lines.flatMap(({ id }) => [id + '.wav', id + '.words.json']), 'split.json']) {
    const buf = await optional(join(dir, file), file.endsWith('.wav') ? 128 * 1024 * 1024 : 16 * 1024 * 1024)
    if (!buf) {
      if (file.endsWith('.wav')) fail('Missing sentence audio. Select a complete take.')
      continue
    }
    hashes.push([file, digest(buf)])
    if (target) await writeFile(join(target, file), buf, { flag: 'wx' })
  }
  return digest(JSON.stringify(hashes))
}
async function inputs(video: VideoService, job: VideoJob, q: VideoTimelineRequest) {
  if (job.kind !== 'clip' || job.status !== 'done' || !job.out || !job.clipHash)
    fail('Choose a completed clip with a verified checksum.')
  validateEpisode(job.episode)
  projectPath(job.episode, job.out)
  const movie = await optional(job.out, 32 * 1024 * 1024)
  if (!movie || digest(movie) !== job.clipHash) fail('The clip changed. Generate it again.')
  const raw = await optional(job.episode, 4_000_000)
  if (!raw) fail('Episode not found.')
  const data = source.parse(JSON.parse(raw.toString()))
  const dir = dirname(job.episode)
  const take = q.audioJob ? video.get(q.audioJob) : undefined
  if (take && (take.status !== 'done' || take.episode !== job.episode || !take.audioDir))
    fail('Choose a completed take from this episode.')
  const audio = take?.audioDir ?? resolve(dir, data.audio_dir ?? 'audio')
  const voices = await optional(join(dir, 'voices.json'), 4_000_000)
  const managed = basename(dirname(audio)) === '.pitter-voice'
  const stale = staleTake(job.episode, audio)
  if (stale) fail(stale)
  const manifest = managed ? await optional(join(audio, 'takes.json'), 16_000_000) : undefined
  const recordings = await sentences(data.lines, audio)
  const revision = digest(
    JSON.stringify([
      recordings,
      digest(raw),
      job.clipHash,
      audio,
      voices && digest(voices),
      manifest && digest(manifest),
    ]),
  )
  return { recordings, data, dir, audio, voices, manifest, revision, movie }
}
type Inputs = Awaited<ReturnType<typeof inputs>>
async function measure(
  video: VideoService,
  job: VideoJob,
  input: Inputs,
  inspect: typeof probe,
): Promise<VideoClipTimeline> {
  const { data, audio } = input
  const [check, duration] = await Promise.all([
    video.check({ episode: job.episode, audio }),
    inspect(job.out!, video.tool('ffprobe')),
  ])
  if (!Number.isFinite(duration) || duration <= 0) fail('Cannot measure the clip duration.')
  if (!check.ok || check.audio !== 'ok')
    fail(check.errors[0]?.message ?? 'Select a take or prepare the episode audio first.')
  const spans = check.spans
  if (!spans || spans.length !== data.scenes.length) fail('Rebuild the video engine to read scene times.')
  const lines = new Map(data.lines.map((l) => [l.id, l.narration]))
  const scenes = data.scenes.map(({ kind, lines: ids }, i) => {
    const [start, end] = spans[i]!
    return {
      kind,
      start,
      end,
      text:
        ids
          ?.map((id) => lines.get(id))
          .join(' ')
          .slice(0, 160) ?? '',
      selectable: !!ids?.length && end > start,
    }
  })
  return { scenes, duration, fps: data.format.fps, revision: digest(JSON.stringify([input.revision, spans, duration])) }
}
export async function clipTimeline(video: VideoService, job: VideoJob, q: VideoTimelineRequest, inspect = probe) {
  return measure(video, job, await inputs(video, job, q), inspect)
}

// Copy only the sentences used by the episode. A later patch must never write to the original take.
async function audioCopy(input: Inputs, folder: string, raw: string) {
  const audio = join(folder, input.data.audio_dir!)
  await mkdir(audio, { recursive: true })
  if ((await sentences(input.data.lines, input.audio, audio)) !== input.recordings)
    fail('Audio changed while copying. Reload the timeline.')
  if (input.voices) await writeFile(join(folder, 'voices.json'), input.voices)
  if (input.manifest) {
    const meta = JSON.parse(input.manifest.toString())
    meta.revision = digest(raw)
    await writeFile(join(audio, 'takes.json'), JSON.stringify(meta, null, 2))
  }
  return audio
}
function replace(input: Inputs, job: VideoJob, q: VideoPlacementRequest, plan: VideoClipTimeline, folder: string) {
  const span = plan.scenes[q.scene]
  if (!span?.selectable || q.from >= plan.duration) fail('Select a narrated scene and a valid clip start.')
  const out = Math.min(plan.duration, q.from + span.end - span.start)
  if (!q.hold && span.end - span.start - (out - q.from) > 1 / plan.fps + 1e-5)
    fail('Confirm the last-frame hold or choose a longer clip.')
  const data = input.data
  const { lines, signature, overlays } = data.scenes[q.scene]!
  data.scenes[q.scene] = {
    kind: 'footage',
    lines,
    signature,
    overlays,
    clip: join(basename(folder), 'clip.mp4'),
    composition_sha256: job.clipHash,
    in: q.from,
    out,
    fit: q.fit,
    rights: 'Generated locally with Wan. Review usage rights before publishing.',
  }
  data.base_dir = resolve(input.dir, data.base_dir ?? '.')
  data.audio_dir = input.manifest ? '.pitter-voice/take-source' : 'audio'
  return JSON.stringify(data, null, 2) + '\n'
}
export async function placeClip(
  video: VideoService,
  job: VideoJob,
  q: VideoPlacementRequest,
  inspect = probe,
): Promise<VideoEdit> {
  const input = await inputs(video, job, q)
  const plan = await measure(video, job, input, inspect)
  if (q.revision !== plan.revision) fail('The episode or timing changed. Reload the timeline.')
  const folder = await mkdtemp(join(input.dir, 'pitter-edit-'))
  try {
    const episode = join(folder, 'episode.json')
    const raw = replace(input, job, q, plan, folder)
    const audio = await audioCopy(input, folder, raw)
    await writeFile(episode, raw, { flag: 'wx' })
    await writeFile(join(folder, 'clip.mp4'), input.movie, { flag: 'wx' })
    const checked = await video.check({ episode, audio, deep: true })
    if (!checked.ok) fail(checked.errors[0]?.message ?? 'The edited episode failed validation.')
    if (JSON.stringify(checked.spans) !== JSON.stringify(plan.scenes.map((s) => [s.start, s.end])))
      fail('Scene timing changed while copying the audio.')
    if ((await inputs(video, job, q)).revision !== input.revision) fail('The episode changed. Reload the timeline.')
    video.production(episode)
    return { episode, audio }
  } catch (e) {
    await rm(folder, { recursive: true, force: true })
    throw e
  }
}
