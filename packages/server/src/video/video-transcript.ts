import { lstatSync, readFileSync } from '../diagnostics/sync-fs.js'
import { dirname, join, resolve } from 'node:path'
import * as z from 'zod'
import { readAlignedWords } from './word-speakers.js'
import type { VideoIssue } from '@pitter/protocol'

const episodeSchema = z.object({
  audio_dir: z.string().optional(),
  lines: z
    .array(z.object({ id: z.string().regex(/^[\w-]{1,80}$/), narration: z.string(), speaker: z.string().optional() }))
    .max(2000),
})
const transcription = z.object({ id: z.string(), words: z.array(z.object({ text: z.string() })) })

function read(file: string, limit = 4_000_000): unknown {
  const info = lstatSync(file, { throwIfNoEntry: false })
  if (!info?.isFile() || info.size > limit) return
  return JSON.parse(readFileSync(file, 'utf8'))
}

function readWords(file: string) {
  try {
    return read(file, 128_000)
  } catch {
    return undefined
  }
}

function words(s: string) {
  // ASR may split punctuation into separate tokens. Preserve numerical meaning.
  return (
    s
      .normalize('NFC')
      .replace(/−/gu, '-')
      .replace(/(?<=\d)\s*\.\s*(?=\d)/gu, '.')
      // Whisper alternates between 12,900원 and 1만 2,900원. Require an explicit
      // multiplier so a particle such as 달에만 cannot turn 2,900 into 12,900.
      .replace(/(?<![\d.,])([1-9]\d{0,3})만\s*([1-9],\d{3}|[1-9]\d{0,3})(?=\s*원)/gu, (_, high: string, low: string) =>
        String(Number(high) * 10000 + Number(low.replace(',', ''))),
      )
      .match(/[+-](?=\s*\d)|\d+(?:\.\d+)?|%|\p{L}+|\p{N}/gu) ?? []
  )
}
function near(parts: string[], offset: number) {
  for (const word of parts) {
    if (offset < word.length) return word.slice(0, 64)
    offset -= word.length
  }
  return '…'
}

function compare(script: string, heard: string) {
  const a = words(script),
    b = words(heard)
  const left = a.join('').toLowerCase(),
    right = b.join('').toLowerCase()
  if (left === right) return
  let i = 0
  while (left[i] === right[i]) i++
  return 'Check the recording. Script “' + near(a, i) + '”, transcript “' + near(b, i) + '”.'
}

function heardLine(dir: string, line: { id: string; speaker?: string }, speaker?: string) {
  const raw = readWords(join(dir, line.id + '.words.json'))
  const legacy = transcription.safeParse(raw)
  const aligned = legacy.success ? undefined : readAlignedWords(raw, line.speaker)
  const entry = legacy.data ?? aligned
  if (!entry || entry.id !== line.id) return
  // Compare a whole line only when it belongs to the selected speaker.
  if (speaker && !line.speaker && (!aligned?.words.length || !aligned.words.every((w) => w.speaker === speaker))) return
  return entry.words.map((w) => w.text).join(' ')
}

// Compare only aligned takes. A mismatch is a listening cue, never an automatic retake.
export function transcriptIssues(episode: string, audio?: string, speaker?: string): VideoIssue[] {
  const issues: VideoIssue[] = []
  try {
    const base = dirname(episode)
    const ep = episodeSchema.parse(read(episode))
    const dir = audio ?? resolve(base, ep.audio_dir ?? 'audio')
    const split = read(join(dir, 'split.json'))
    if (!Array.isArray(split)) return []
    // Give low alignment scores priority before the 20-issue cap, even late in a long take.
    const priority = new Map<string, number>()
    for (const row of split) {
      const score = row?.score
      priority.set(row?.id, typeof score === 'number' && score >= 0 && score < 0.8 ? score : 1)
    }
    const edits = z
      .record(z.string(), z.object({ spoken: z.string().optional() }))
      .parse(read(join(base, 'voices.json')) ?? {})
    const lines = ep.lines
      .filter((line) => (!speaker || !line.speaker || speaker === line.speaker) && priority.has(line.id))
      .sort((a, b) => (priority.get(a.id) ?? 1) - (priority.get(b.id) ?? 1))
    for (const line of lines) {
      const heard = heardLine(dir, line, speaker)
      if (heard === undefined) continue
      const message = compare(edits[line.id]?.spoken ?? line.narration, heard)
      if (message) issues.push({ code: 'check_transcript', line: line.id, message })
      if (issues.length >= 20) break
    }
  } catch {
    /* An incomplete transcript cannot establish a mismatch. */
  }
  return issues
}

export function splitWarning(episode: string, speaker?: string, warning?: string, audio?: string) {
  const lines = transcriptIssues(episode, audio, speaker).map((i) => i.line + ': ' + i.message)
  return [warning, ...lines].filter(Boolean).join('\n') || undefined
}
