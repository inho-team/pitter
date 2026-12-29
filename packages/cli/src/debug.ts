import { DebugRequest } from '@pitter/protocol'
import * as z from 'zod'
import { args, json, text, UsageError } from './args.js'
import { call } from './client.js'
import type { Io } from './io.js'

const count = (s: string | undefined) => (s && /^\d+$/.test(s) ? Number(s) : NaN)

async function replacement(io: Io) {
  const change = z.strictObject({ oldText: z.string().min(1).max(8192), newText: z.string().max(8192) })
  const input = await io.stdin()
  try {
    return change.parse(JSON.parse(input))
  } catch {
    throw new UsageError('Pass oldText and newText as JSON on standard input. Limit each to 8192 characters.')
  }
}

async function request(op: string | undefined, argv: string[], io: Io) {
  switch (op) {
    case 'list':
      return { op, project: args(argv, { json }, 1).positionals[0] }
    case 'start': {
      const {
        positionals: [project, profile, digest],
        values: { file, line, parent },
      } = args(argv, { json, file: text, line: text, parent: text }, 3)
      const breakpoint = file === undefined && line === undefined ? undefined : { file, line: count(line) }
      return { op, project, profile, digest, breakpoint, parent }
    }
    case 'read': {
      const {
        positionals: [project, id],
        values: { after },
      } = args(argv, { json, after: text }, 2)
      return { op, project, id, after: count(after ?? '0') }
    }
    case 'control': {
      const [project, id, generation, action] = args(argv, { json }, 4).positionals
      return { op, project, id, generation: count(generation), action }
    }
    case 'source': {
      const [project, id, file, line] = args(argv, { json }, 4).positionals
      return { op, project, id, file, line: count(line) }
    }
    case 'patch': {
      const [project, id, file, digest] = args(argv, { json }, 4).positionals
      return { op, project, id, file, digest, ...(await replacement(io)) }
    }
    case 'network': {
      const [page, action] = args(argv, { json }, 2).positionals
      return { op, page, action }
    }
    default:
      throw new UsageError('Choose list, start, read, control, source, patch or network.')
  }
}

const run = z.looseObject({ id: z.string(), generation: z.number(), phase: z.string() })
const reply = z
  .object({
    profiles: z.array(z.looseObject({ id: z.string(), digest: z.string() })).optional(),
    runs: z.array(run).optional(),
    run: run.optional(),
    lines: z.array(z.looseObject({ seq: z.number(), text: z.string() })).optional(),
    gap: z.boolean().optional(),
    source: z
      .object({ file: z.string(), first: z.number(), lines: z.array(z.string()), digest: z.string() })
      .optional(),
    network: z
      .array(z.looseObject({ method: z.string(), origin: z.string(), status: z.number(), durationMs: z.number() }))
      .optional(),
    active: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0)

export async function debug(command: string | undefined, argv: string[], io: Io) {
  const parsed = DebugRequest.safeParse(await request(command, argv, io))
  if (!parsed.success)
    throw new UsageError(
      'Check the debug arguments with pitter debug --help. For a breakpoint, provide both --file and --line.',
    )
  const result = await call(io, 'POST', '/debug', reply, parsed.data, 11 * 60_000)
  io.out(JSON.stringify(result) + '\n')
  return 0
}
