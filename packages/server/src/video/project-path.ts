import type { VideoJob } from '@pitter/protocol'
import { absolutePath } from './engine-process.js'
import { lstatSync, readFileSync, existsSync, statSync } from '../diagnostics/sync-fs.js'
import { basename, dirname, isAbsolute, join, relative, resolve, sep, win32 } from 'node:path'
import { VideoError } from './video-error.js'
import { outputPaths, defaultOutput } from './video-output.js'

function reject(): never {
  throw new VideoError('bad_request', 'Keep video files inside the project folder and avoid links or parent paths.')
}

function safeParts(path: string) {
  if (path.includes('\0') || path.split(/[\\/]/).includes('..')) reject()
}

// Check each component, including dangling links and the last existing directory of a new output.
function inside(root: string, path: string) {
  safeParts(path)
  const rel = relative(root, path)
  if (isAbsolute(rel) || rel.split(sep).includes('..') || rel.includes(':')) reject()
  let current = root
  for (const part of rel.split(sep)) {
    current = join(current, part)
    const stat = lstatSync(current, { throwIfNoEntry: false })
    if (stat?.isSymbolicLink() || (stat?.isFile() && stat.nlink > 1)) reject()
  }
  return path
}

export function projectPath(source: string, path: string) {
  if (!isAbsolute(source) || !isAbsolute(path)) reject()
  safeParts(source)
  const root = dirname(source)
  if (lstatSync(root, { throwIfNoEntry: false })?.isSymbolicLink() || dirname(root) === root || root === resolve(path))
    reject()
  inside(root, source)
  return inside(root, path)
}

export function renderPath(episode: string, out: string) {
  for (const file of outputPaths(out)) projectPath(episode, file)
}

const assets = new Set([
  'file',
  'logo',
  'clip',
  'data_file',
  'image',
  'icon',
  'countries',
  'shade',
  'path',
  'src',
  'texture',
  'model',
  'glb',
])

function local(root: string, path: string) {
  if (isAbsolute(path) || win32.isAbsolute(path) || path.includes(':')) reject()
  safeParts(path)
  return inside(root, resolve(root, path))
}

export function validateEpisode(episode: string, raw?: string, audio?: string) {
  projectPath(episode, episode)
  const dir = dirname(episode)
  const stat = lstatSync(episode)
  if (!stat.isFile() || stat.size > 8 * 1024 * 1024 || !episode.endsWith('.json')) reject()
  let doc: unknown
  try {
    doc = JSON.parse(raw ?? readFileSync(episode, 'utf8'))
  } catch {
    throw new VideoError('bad_request', 'Choose a valid episode JSON file.')
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) reject()
  if ('channel' in doc && typeof doc.channel === 'string' && /[\\/:]/.test(doc.channel)) reject()
  const root = assetRoot(dir, doc)
  checkAudio(dir, doc, episode, audio)
  function visit(node: unknown, depth: number) {
    if (depth > 100) reject()
    if (!node || typeof node !== 'object') return
    for (const [name, value] of Object.entries(node)) {
      if (assets.has(name) && typeof value === 'string') local(root, value)
      else visit(value, depth + 1)
    }
  }
  visit(doc, 0)
  return episode
}
export function videoFile(p: string, what: string, audio?: string): string {
  const path = absolutePath(p, what)
  if (!existsSync(path) || !statSync(path).isFile())
    throw new VideoError('bad_request', `The ${what} file does not exist: ${p}`)
  return what === 'episode.json' ? validateEpisode(path, undefined, audio) : path
}

export function checkQueued(job: VideoJob, next: { args: string[]; out?: string }, jobs: Iterable<VideoJob>) {
  const i = next.args.indexOf('--audio')
  validateEpisode(job.episode, undefined, i < 0 ? undefined : next.args[i + 1])
  if (job.kind === 'render') {
    next.out ??= defaultOutput(job, jobs)
    renderPath(job.episode, next.out)
  }
}
export function shortPath(q: { out: string; episode: string }) {
  const out = absolutePath(q.out, 'output')
  projectPath(q.episode, out)
  if (!out.endsWith('.json') || dirname(out) !== dirname(q.episode))
    throw new VideoError('bad_request', 'Save the short as a new JSON file beside the episode.')
  return out
}
function assetRoot(dir: string, doc: object) {
  // Edits made by placeClip are direct children of the original project.
  const base = 'base_dir' in doc && typeof doc.base_dir === 'string' ? doc.base_dir : '.'
  const edited =
    /^pitter-edit-[a-zA-Z0-9]{6}$/.test(basename(dir)) &&
    base === dirname(dir) &&
    lstatSync(join(base, 'episode.json'), { throwIfNoEntry: false })?.isFile() &&
    !lstatSync(dir).isSymbolicLink()
  return edited ? base : local(dir, base)
}
function checkAudio(dir: string, doc: object, episode: string, audio?: string) {
  const configured = local(dir, 'audio_dir' in doc && typeof doc.audio_dir === 'string' ? doc.audio_dir : 'audio')
  const voices = audio ? projectPath(episode, audio) : configured
  const draft = local(dir, 'draft/audio')
  for (const fixed of ['production.json', '.pitter-voice', 'audio/split.json']) local(dir, fixed)
  if ('lines' in doc && Array.isArray(doc.lines))
    for (const line of doc.lines) {
      if (typeof line?.id !== 'string') continue
      if (/[\\/:]/.test(line.id) || line.id === '.' || line.id === '..') reject()
      for (const target of [voices, draft, local(dir, 'audio')]) local(target, line.id + '.wav')
    }
}
