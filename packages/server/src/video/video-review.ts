import { renderPath } from './project-path.js'
import { staleTake } from './synthesis.js'
import { missingSentenceAudio } from './video-audio.js'
import { recordCues } from './video-cues.js'
import type { VideoJob, VideoJobCreate } from '@pitter/protocol'
import { randomBytes } from 'node:crypto'
import { existsSync, linkSync, rmSync, statSync } from '../diagnostics/sync-fs.js'
import { basename, dirname, join } from 'node:path'
import { absolutePath, VideoError } from './engine-process.js'
import { outputPaths } from './video-output.js'
import { parseJson } from './video-response.js'

type Render = Extract<VideoJobCreate, { kind: 'render' }>
type Proof = NonNullable<VideoJob['review']>
export type ReviewRun = { audio?: string; pin?: Proof & { file: string }; stage?: string; proof?: Proof }

export function reviewRun(input: Render, episode: string, jobs: Map<string, VideoJob>): ReviewRun | undefined {
  const { audio, reviewId, final } = input
  const dir = dirname(episode)
  if (
    !reviewId &&
    !existsSync(join(dir, 'production.json')) &&
    !existsSync(join(dir, '.pitter-voice')) &&
    !audio?.includes('.pitter-voice') &&
    !audio?.includes('.pitter-patch-')
  )
    return
  if (!final && !reviewId) return { audio }
  const j = reviewId && jobs.get(reviewId)
  if (
    !final ||
    !j ||
    j.status !== 'done' ||
    j.final ||
    j.episode !== episode ||
    !j.out ||
    !j.review ||
    j.review.audio !== audio
  )
    throw new VideoError('bad_request', 'Choose a completed review of this episode and audio before exporting.')
  return { audio, pin: { inputs: j.review.inputs, movie: j.review.movie, file: j.out } }
}

export function renderEnv(env: NodeJS.ProcessEnv, run: ReviewRun | undefined, args: string[], out: string | undefined) {
  if (!run) return env
  if (run.pin && out) {
    run.stage = join(dirname(out), '.export-' + randomBytes(12).toString('hex') + '.mp4')
    args[args.indexOf('--out') + 1] = run.stage
  }
  return { ...env, VENGINE_REVIEW: JSON.stringify(run.pin ?? {}) }
}

export function captureProof(run: ReviewRun | undefined, text: string) {
  if (!run || !text.startsWith('PITTER_REVIEW ')) return false
  const p = parseJson(text.slice('PITTER_REVIEW '.length))
  const inputs = p?.review_inputs_sha256
  const movie = p?.mp4_sha256
  const hash = /^[a-f0-9]{64}$/
  if (
    typeof inputs === 'string' &&
    hash.test(inputs) &&
    typeof movie === 'string' &&
    hash.test(movie) &&
    p?.page_numbers === !run.pin
  )
    run.proof = { inputs, movie, audio: run.audio }
  return true
}

// Publish the movie last. Hard links fail if another job already owns a target.
function publish(stage: string, out: string) {
  const files = outputPaths(stage)
  const targets = outputPaths(out)
  const created: string[] = []
  try {
    for (const i of [...files.keys()].reverse()) {
      if (i && !existsSync(files[i]!)) continue
      linkSync(files[i]!, targets[i]!)
      created.push(targets[i]!)
    }
  } catch (e) {
    for (const path of created) rmSync(path, { force: true })
    throw e
  }
}

export function collectRender(job: VideoJob, out: string, run?: ReviewRun) {
  if (run) {
    if (!run.proof || (run.pin && run.pin.inputs !== run.proof.inputs))
      throw new Error('Missing or mismatched render proof. Rebuild the engine and review again.')
    if (run.stage) publish(run.stage, out)
    else job.review = run.proof
  }
  job.out = out
  recordCues(job, out)
  job.outputs = outputPaths(out)
    .filter((p) => existsSync(p))
    .map((p) => ({ name: basename(p), bytes: statSync(p).size }))
}

export function discardStage(run?: ReviewRun) {
  if (run?.stage) for (const path of outputPaths(run.stage)) rmSync(path, { force: true })
}

export function prepareRender(input: Render, episode: string, jobs: Map<string, VideoJob>, themes: string) {
  let review: ReviewRun | undefined
  const final = input.final === true
  const out = input.out ? absolutePath(input.out, 'output') : undefined
  if (out && !out.endsWith('.mp4')) throw new VideoError('bad_request', 'The output must be an .mp4 file.')
  if (out) renderPath(episode, out)
  const args = ['render', episode, '--progress', '--themes', themes]
  if (input.audio) args.push('--audio', absolutePath(input.audio, 'audio folder'))
  if (input.draft) {
    if (input.final || input.audio || input.reviewId)
      throw new VideoError('bad_request', 'Draft renders cannot use final, review or audio.')
    args.push('--draft')
  } else {
    const missing = staleTake(episode, input.audio) ?? missingSentenceAudio(episode, input.audio)
    if (missing) throw new VideoError('bad_request', missing)
    review = reviewRun(input, episode, jobs)
  }
  if (final) args.push('--no-page-numbers')
  return { review, args, out }
}
