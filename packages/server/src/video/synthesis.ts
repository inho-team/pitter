import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { release } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import {
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import * as z from 'zod'
import type { VideoJobCreate } from '@pitter/protocol'
import { digest } from './production.js'

const run = promisify(execFile)
const voice = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[\p{L}\p{N} ()_-]+$/u)
const rate = z.number().int().min(80).max(350)
const text = z
  .string()
  .trim()
  .min(1)
  .max(4000)
  .refine((s) => !s.includes('[[') && !s.includes('\0'))
const script = z.object({
  lines: z
    .array(z.object({ id: z.string().regex(/^[\w-]{1,80}$/), narration: text }))
    .min(1)
    .max(2000),
})
const overrides = z.record(
  z.string(),
  z.object({ spoken: text.optional(), voice: voice.optional(), rate: rate.optional() }).strict(),
)
export type Synthesis = Extract<VideoJobCreate, { kind: 'synthesize' }>
export type Speak = (
  input: { voice: string; rate: number; spoken: string },
  out: string,
  signal: AbortSignal,
) => Promise<void>
export function macVoice(ffmpeg: string): Speak {
  return async (input, out, signal) => {
    const aiff = out + '.aiff'
    const options = { signal, timeout: 120000 }
    try {
      await run('/usr/bin/say', ['-v', input.voice, '-r', String(input.rate), '-o', aiff, '--', input.spoken], options)
      await run(
        ffmpeg,
        ['-nostdin', '-v', 'error', '-i', aiff, '-ar', '48000', '-ac', '1', '-c:a', 'pcm_s16le', '-bitexact', out],
        options,
      )
    } finally {
      rmSync(aiff, { force: true })
    }
  }
}

// The provider emits canonical PCM with a 44-byte header. Reject truncated and silent takes.
function verify(path: string) {
  const info = lstatSync(path)
  if (!info.isFile() || info.size > 64 * 1024 * 1024) throw new Error('Invalid voice file')
  const b = readFileSync(path)
  if (
    b.length < 46 ||
    b.toString('ascii', 0, 4) !== 'RIFF' ||
    b.toString('ascii', 8, 16) !== 'WAVEfmt ' ||
    b.readUInt16LE(20) !== 1 ||
    b.readUInt16LE(22) !== 1 ||
    b.readUInt32LE(24) !== 48000 ||
    b.readUInt16LE(34) !== 16 ||
    b.toString('ascii', 36, 40) !== 'data' ||
    b.readUInt32LE(40) !== b.length - 44 ||
    b.length % 2
  )
    throw new Error('Expected 48 kHz mono PCM WAV')
  let peak = 0
  for (let i = 44; i < b.length; i += 2) peak = Math.max(peak, Math.abs(b.readInt16LE(i)))
  if (peak < 32) throw new Error('The synthesized sentence is silent.')
  return { samples: (b.length - 44) / 2, hash: digest(b), peak }
}

export async function synthesize(
  q: Synthesis,
  speak: Speak,
  signal: AbortSignal,
  progress: (completed: number, total: number, reused: number) => void,
) {
  const dir = dirname(q.episode)
  const original = readFileSync(q.episode, 'utf8')
  const { lines } = script.parse(JSON.parse(original))
  const readSettings = () => readVoiceSettings(dir)
  const settings = readSettings()
  const edits = overrides.parse(JSON.parse(settings))
  const ids = new Set(lines.map((l) => l.id.toLowerCase()))
  if (ids.size !== lines.length || Object.keys(edits).some((id) => !lines.some((l) => l.id === id)))
    throw new Error('Duplicate or unknown sentence ID')
  const root = join(dir, '.pitter-voice')
  if (!lstatSync(root, { throwIfNoEntry: false })) mkdirSync(root, { mode: 0o700 })
  if (!lstatSync(root).isDirectory()) throw new Error('Invalid voice directory')
  const temp = mkdtempSync(join(root, '.pending-'))
  const takes = []
  let reused = 0
  try {
    progress(0, lines.length, 0)
    for (const line of lines) {
      signal.throwIfAborted()
      const input = sentenceInput(q, line, edits)
      const key = digest(JSON.stringify(['mac-say-v1', release(), input]))
      const cache = join(root, key + '.wav')
      const out = join(temp, line.id + '.wav')
      let cached = false
      try {
        if (verify(cache).hash === readFileSync(cache + '.sha256', 'utf8')) {
          copyFileSync(cache, out)
          cached = true
          reused++
        }
      } catch {
        /* A missing or damaged cache entry is rebuilt. */
      }
      if (!cached) await speak(input, out, signal)
      signal.throwIfAborted()
      const stats = verify(out)
      if (!cached) {
        copyFileSync(out, join(temp, 'cache'))
        renameSync(join(temp, 'cache'), cache)
        writeFileSync(join(temp, 'checksum'), stats.hash)
        renameSync(join(temp, 'checksum'), cache + '.sha256')
      }
      takes.push({ id: line.id, ...input, key, ...stats })
      progress(takes.length, lines.length, reused)
    }
    signal.throwIfAborted()
    if (readFileSync(q.episode, 'utf8') !== original || readSettings() !== settings)
      throw new Error('The script or voices changed. Synthesize again.')
    writeFileSync(
      join(temp, 'takes.json'),
      JSON.stringify({ revision: digest(original), settings: digest(settings), takes }, null, 2),
    )
    const audioDir = join(root, 'take-' + temp.slice(-6))
    renameSync(temp, audioDir)
    return { audioDir, outputs: takes.map((t) => ({ name: t.id + '.wav', bytes: t.samples * 2 + 44 })) }
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

function sentenceInput(q: Synthesis, line: { id: string; narration: string }, edits: z.infer<typeof overrides>) {
  const edit = Object.hasOwn(edits, line.id) ? edits[line.id] : undefined
  return {
    voice: voice.parse(edit?.voice ?? q.voice ?? 'Yuna'),
    rate: rate.parse(edit?.rate ?? q.rate ?? 175),
    spoken: edit?.spoken ?? line.narration,
  }
}

function readVoiceSettings(dir: string) {
  const file = join(dir, 'voices.json')
  const info = lstatSync(file, { throwIfNoEntry: false })
  if (!info) return '{}'
  if (!info.isFile() || info.size > 4_000_000) throw new Error('Invalid voices.json')
  return readFileSync(file, 'utf8')
}

export function staleTake(episode: string, audio?: string) {
  if (!audio || basename(dirname(resolve(audio))) !== '.pitter-voice') return
  try {
    const meta = JSON.parse(readFileSync(join(audio, 'takes.json'), 'utf8'))
    const raw = readFileSync(episode, 'utf8')
    if (meta.revision !== digest(raw) || meta.settings !== digest(readVoiceSettings(dirname(episode))))
      return 'The script or voice settings changed. Synthesize a new take.'
    const { lines } = script.parse(JSON.parse(raw))
    if (
      lines.length !== meta.takes.length ||
      lines.some(({ id }, i) => id !== meta.takes[i].id || verify(join(audio, id + '.wav')).hash !== meta.takes[i].hash)
    )
      return 'The synthesized audio changed. Synthesize a new take.'
  } catch {
    return 'Cannot verify the synthesized take. Synthesize again.'
  }
}
