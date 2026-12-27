import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { CliTerminalMade, CliTerminalClosed, CliTerminalRead } from '@pitter/protocol'
import * as z from 'zod'
import { args, json, required, text, UsageError } from './args.js'
import { call, CliError } from './client.js'
import { print, query } from './lookup.js'
import type { Io } from './io.js'
import { narrationText, narrationWav } from './video-speech.js'
import { storyboardData } from './video-storyboard.js'

const chunkSize = 12288
const worker = String.raw`D:\PitterVideo\.venv\Scripts\python.exe -I D:\PitterVideo\worker.py`
const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex')
const field = z.string().trim().min(1).max(1200)
const hash = z.string().regex(/^[0-9a-f]{64}$/)
const seed = z.int().min(0).max(4294967295)
const spec = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('speech'),
    speaker: z.enum(['Sohee', 'Ryan', 'Aiden']),
    seed,
    text: field.max(500),
    style: field.max(200),
  }),
  z
    .strictObject({
      kind: z.literal('dialogue'),
      portrait: hash,
      speech: hash,
      flacSha256: hash,
      frames: z
        .int()
        .min(17)
        .max(81)
        .refine((n) => n % 4 === 1),
      motion: field,
      seed,
      decode: z.literal('preroll').optional(),
      steps: z.literal(20).optional(),
      resolution: z.literal('768x432').optional(),
    })
    .refine((q) => !q.resolution || q.frames <= 49),
  z.strictObject({ kind: z.literal('story'), brief: field, count: z.int().min(1).max(8) }),
  z.strictObject({ kind: z.literal('clip'), visual: field, motion: field, seed, character: z.boolean().optional() }),
  z.strictObject({ kind: z.literal('reference'), visual: field, seed, character: z.boolean().optional() }),
  z.strictObject({
    kind: z.literal('animate'),
    reference: hash,
    sha256: hash,
    motion: field,
    seed,
    character: z.boolean().optional(),
  }),
])
const partInfo = z.tuple([
  z.coerce
    .number()
    .int()
    .min(1)
    .max(32 * 1024 * 1024),
  z.string().regex(/^[0-9a-f]{64}$/),
  z.enum(['0', '1']),
])
type Part = { size: number; digest: string; cached: boolean; bytes: Buffer }

const workerErrors = new Map([
  ['GpuBusy', 'The GPU is busy. Retry the same request after the running job finishes.'],
  ['LowDiskSpace', 'The GPU worker needs at least 2 GiB of free disk space.'],
  ['Cancelled', 'This request was cancelled. Change the seed or brief to start a new job.'],
  ['PromptMissing', 'The saved prompt is missing from ComfyUI. Inspect the output folder before choosing a new seed.'],
])

export function parsePart(lines: string[], key: string, index: number): Part | undefined {
  const end = lines.lastIndexOf('END ' + key + ' ' + index)
  const start = lines.lastIndexOf('PV1 ' + key + ' ' + index)
  if (end < 0 || end < start) {
    const failure = lines.find((line) => /^PV1-ERROR [A-Za-z]+$/.test(line))
    if (failure) throw new CliError(workerErrors.get(failure.slice(10)) ?? 'GPU worker failed: ' + failure.slice(10))
    if (lines.some((line) => /CommandNotFoundException|can.t open file .*worker\.py/.test(line)))
      throw new CliError('Install the video worker in D:\\PitterVideo on the selected PC.')
    return
  }
  const meta = lines[start + 1]?.split(' ')
  const info = partInfo.safeParse(meta?.slice(1))
  if (start < 0 || meta?.[0] !== 'META' || !info.success) throw new CliError('Missing GPU output header.')
  const [size, digest, cached] = info.data
  const encoded = lines.slice(start + 2, end).join('')
  const bytes = Buffer.from(encoded, 'base64')
  if (bytes.toString('base64') !== encoded || bytes.length !== Math.min(chunkSize, size - index * chunkSize))
    throw new CliError('Incomplete GPU output chunk.')
  return { size, digest, cached: cached === '1', bytes }
}

async function receive(io: Io, host: string, id: string, key: string, index: number) {
  const path = '/terminals/' + encodeURIComponent(id)
  if (index > 0)
    await call(
      io,
      'POST',
      path + '/input',
      z.object({ ok: z.literal(true) }),
      { host, text: worker + ' ' + key + ' ' + index, enter: true, interrupt: false },
      60000,
    )
  const deadline = io.now() + (index ? 30000 : 780000)
  do {
    if (io.env.PITTER_VIDEO_STOP && existsSync(io.env.PITTER_VIDEO_STOP)) throw new CliError('Transfer canceled.')
    const { output } = await call(
      io,
      'GET',
      path + '/output' + query({ host, limit: '300' }),
      z.object({ output: CliTerminalRead }),
      undefined,
      30000,
    )
    if (output.id !== id || output.hostId !== host) throw new CliError('Worker output came from another device.')
    const part = parsePart(output.lines, key, index)
    if (part) return part
    await delay(index ? 350 : 1200)
  } while (io.now() < deadline)
  throw new CliError('Worker timed out. Check the GPU job before retrying.')
}

async function transfer(io: Io, host: string, id: string, key: string) {
  const first = await receive(io, host, id, key, 0)
  const chunks = [first.bytes]
  for (let i = 1; i * chunkSize < first.size; i++) {
    const part = await receive(io, host, id, key, i)
    if (part.digest !== first.digest || part.size !== first.size)
      throw new CliError('GPU output changed during transfer.')
    chunks.push(part.bytes)
  }
  const bytes = Buffer.concat(chunks)
  if (sha(bytes) !== first.digest) throw new CliError('GPU output checksum mismatch.')
  return { bytes, sha256: first.digest, cached: first.cached }
}

function input(path: string, episode?: string, speaker?: string, line?: string) {
  try {
    if (statSync(path).size > 20000) throw new Error()
    const raw = JSON.parse(readFileSync(path, 'utf8'))
    if (episode) {
      if (raw.kind !== 'speech' || 'text' in raw) throw new Error()
      raw.text = narrationText(episode, speaker, line)
    }
    const data = spec.parse(raw)
    const bytes = Buffer.from(JSON.stringify(data))
    if (bytes.length > 5000) throw new Error()
    return { data, bytes }
  } catch {
    if (episode)
      throw new UsageError(
        'Use a speech request without text, one narrator (--speaker ID for conversations, --line ID for a single matching sentence), spoken-only overrides and at most 500 characters.',
      )
    throw new UsageError('Expected a short JSON story, speech, dialogue or clip request. See the video worker guide.')
  }
}

function requestOptions(argv: string[], io: Io) {
  const { values, positionals } = args(
    argv,
    {
      host: text,
      worktree: text,
      out: text,
      cancel: { type: 'boolean' },
      episode: text,
      speaker: text,
      line: text,
      json,
    },
    1,
  )
  const host = required('host', values.host)
  if (!z.uuid().safeParse(host).success) throw new UsageError('Use the exact device ID from pitter host list.')
  const worktreeId = required('worktree', values.worktree)
  if (values.cancel && values.out !== undefined) throw new UsageError('Use --cancel without --out.')
  const out = values.cancel ? '' : resolve(io.cwd, required('out', values.out))
  const episode = values.episode === undefined ? undefined : resolve(io.cwd, required('episode', values.episode))
  const speaker = values.speaker === undefined ? undefined : required('speaker', values.speaker)
  const line = values.line === undefined ? undefined : required('line', values.line)
  if (line && !episode) throw new UsageError('Use --line with --episode.')
  if (speaker && !episode) throw new UsageError('Use --speaker with --episode.')
  const path = resolve(io.cwd, positionals[0]!)
  const { data, bytes } = input(path, episode, speaker, line)
  const extension = {
    speech: '.wav',
    story: '.json',
    clip: '.mp4',
    reference: '.png',
    animate: '.mp4',
    dialogue: '.mp4',
  }[data.kind]
  if (!values.cancel && (existsSync(out) || !out.endsWith(extension)))
    throw new UsageError('Choose a new .json, .wav, .png or .mp4 file matching the request.')
  return { values, host, worktreeId, out, episode, speaker, line, path, data, bytes }
}
export async function remote(argv: string[], io: Io): Promise<0> {
  const { values, host, worktreeId, out, episode, speaker, line, path, data, bytes } = requestOptions(argv, io)
  const key = sha(bytes)
  const requestId = io.uuid()
  const { made } = await call(
    io,
    'POST',
    '/terminals',
    z.object({ made: CliTerminalMade }),
    {
      host,
      worktreeId,
      requestId,
      retry: false,
      title: 'Pitter video ' + key.slice(0, 12),
      command: values.cancel
        ? worker + ' ' + key + ' cancel'
        : worker + ' ' + bytes.toString('base64url') + '='.repeat((3 - (bytes.length % 3)) % 3),
    },
    60000,
  )
  if (made.hostId !== host || made.requestId !== requestId) throw new CliError('Unexpected GPU terminal response.')
  try {
    const result = await transfer(io, host, made.id, key)
    if (values.cancel) {
      const status = z.enum(['cancelled', 'completed', 'missing']).safeParse(result.bytes.toString())
      if (!status.success) throw new CliError('Invalid GPU cancellation response.')
      print(io, values.json, { key, status: status.data }, () => status.data + '\n')
      return 0
    }
    if (episode && !input(path, episode, speaker, line).bytes.equals(bytes))
      throw new CliError('Narration changed during synthesis. Review the new text and try again.')
    let file: Buffer = result.bytes
    if (data.kind === 'speech') file = narrationWav(file)
    else if (data.kind === 'story') {
      let story
      try {
        story = storyboardData.parse(JSON.parse(result.bytes.toString()))
      } catch {
        throw new CliError('Invalid shot list from the GPU worker.')
      }
      if (story.shots.length !== data.count) throw new CliError('Unexpected number of shots.')
    } else if (data.kind === 'reference') {
      if (result.bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a')
        throw new CliError('Expected a PNG reference.')
    } else if (result.bytes.toString('ascii', 4, 8) !== 'ftyp') throw new CliError('Expected an MP4 clip.')
    try {
      writeFileSync(out, file, { flag: 'wx', mode: 0o600 })
    } catch {
      throw new CliError('Cannot save the verified result. Choose a new writable output path.')
    }
    print(
      io,
      values.json,
      {
        out,
        key,
        sha256: sha(file),
        ...(data.kind === 'speech' ? { flacSha256: result.sha256 } : {}),
        cached: result.cached,
      },
      () => out + '\n',
    )
    return 0
  } finally {
    try {
      const { closed } = await call(
        io,
        'POST',
        '/terminals/' + encodeURIComponent(made.id) + '/close',
        z.object({ closed: CliTerminalClosed }),
        { host },
        60000,
      )
      if (!closed.stopped) io.err('Could not verify shutdown of ' + made.id + '\n')
    } catch {
      io.err('Check the dedicated video terminal: ' + made.id + '\n')
    }
  }
}
