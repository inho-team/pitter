import { lstatSync } from '../diagnostics/sync-fs.js'
import { join, dirname, isAbsolute } from 'node:path'
import type { VideoJob, VideoJobCreate } from '@pitter/protocol'
import { VideoError } from './engine-process.js'
import { splitWarning } from './video-transcript.js'

type Split = Extract<VideoJobCreate, { kind: 'split' }>
const folder = (episode: string, id: string) => join(dirname(episode), '.pitter-patch-' + id)
export function recordingArgs(q: Split, take: string, episode: string, id: string) {
  const args = ['narration', q.line ? 'patch' : 'split', take, episode]
  if (q.speaker) args.push('--speaker', q.speaker)
  if (q.line) args.push('--line', q.line, '--out', folder(episode, id))
  if (q.audio) {
    if (!q.line || !isAbsolute(q.audio))
      throw new VideoError('bad_request', 'Use an absolute audio folder with a single line.')
    args.push('--audio', q.audio)
  }
  return args
}

export function collectRecording(job: VideoJob, tail: string[], low?: string) {
  const line = job.changedLine
  if (line) {
    const dir = folder(job.episode, job.id)
    const outputs = [line + '.wav', 'previous.' + line + '.wav'].map((name) => {
      const file = lstatSync(join(dir, name))
      if (!file.isFile() || !file.size) throw new Error('Missing comparison recording')
      return { name, bytes: file.size }
    })
    job.audioDir = dir
    job.outputs = outputs
  }
  const note = tail.find((s) => s.startsWith('PATCH_REVIEW '))
  job.warning = splitWarning(job.episode, job.speaker, [low, note].filter(Boolean).join('\n'), job.audioDir)
}
