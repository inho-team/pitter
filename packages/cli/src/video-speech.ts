import { execFileSync } from 'node:child_process'
import * as z from 'zod'
import { existsSync, statSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { CliError } from './client.js'

// The GPU sends lossless 24 kHz mono. Only decode FLAC, never a caller-supplied URL or playlist.
export function narrationWav(data: Buffer): Buffer {
  if (data.toString('ascii', 0, 4) !== 'fLaC') throw new CliError('Expected lossless speech.')
  const dir = mkdtempSync(join(tmpdir(), 'pitter-voice-'))
  const wav = join(dir, 'take.wav')
  try {
    execFileSync(
      'ffmpeg',
      [
        '-nostdin',
        '-v',
        'error',
        '-protocol_whitelist',
        'pipe',
        '-f',
        'flac',
        '-i',
        'pipe:0',
        '-t',
        '120',
        '-ar',
        '48000',
        '-ac',
        '1',
        '-c:a',
        'pcm_s16le',
        '-bitexact',
        wav,
      ],
      { input: data, timeout: 30000, stdio: ['pipe', 'ignore', 'pipe'] },
    )
    const bytes = readFileSync(wav)
    if (bytes.length < 19244 || bytes.length >= 120 * 96000 + 44 || bytes.readUInt32LE(40) !== bytes.length - 44)
      throw new Error()
    return bytes
  } catch {
    throw new CliError('Cannot decode the narration. Check the FLAC file and local ffmpeg.')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const phrase = z.string().trim().min(1).max(500)
const script = z.object({
  speakers: z.record(z.string(), z.object({ name: z.string() })).optional(),
  lines: z
    .array(z.object({ id: z.string().regex(/^[a-zA-Z0-9_-]+$/), narration: phrase, speaker: z.string().optional() }))
    .min(1)
    .max(500),
})
const settings = z.record(z.string(), z.strictObject({ spoken: phrase }))

function read(path: string) {
  if (statSync(path).size > 4_000_000) throw new Error('Large episode')
  return JSON.parse(readFileSync(path, 'utf8'))
}

export function narrationText(path: string, speaker?: string, line?: string) {
  const { lines, speakers = {} } = script.parse(read(path))
  const conversation = Object.keys(speakers).length > 0
  if (
    conversation
      ? !speaker ||
        !Object.hasOwn(speakers, speaker) ||
        lines.some((l) => !l.speaker || !Object.hasOwn(speakers, l.speaker))
      : !!speaker || lines.some((l) => l.speaker !== undefined)
  )
    throw new Error('Select one known conversation speaker.')
  const voices = join(dirname(path), 'voices.json')
  const edits = settings.parse(existsSync(voices) ? read(voices) : {})
  const ids = new Set(lines.map((l) => l.id))
  if (ids.size !== lines.length || Object.keys(edits).some((key) => !ids.has(key)))
    throw new Error('Expected one narrator and distinct lines.')
  return phrase.parse(
    lines
      .filter((l) => l.speaker === speaker && (line === undefined || l.id === line))
      .map((l) => (Object.hasOwn(edits, l.id) ? edits[l.id]!.spoken : l.narration))
      .join(' '),
  )
}
