import { KibitzerRequest } from '@pitter/protocol'
import * as z from 'zod'
import { args, json, text, UsageError } from './args.js'
import { call } from './client.js'
import type { Io } from './io.js'

function parse(command: string | undefined, rest: string[]) {
  if (command === 'lesson') {
    const [op, ...more] = rest
    if (op === 'add') {
      const {
        values: { json: _, ...values },
      } = args(
        more,
        { scope: text, target: text, when: text, text, evidence: text, cue: text, pitfall: text, strategy: text, json },
        0,
      )
      return { op, ...values }
    }
    if (op === 'list' || op === 'show' || op === 'remove') {
      const {
        positionals: [id],
      } = args(more, { json }, op === 'list' ? 0 : 1)
      return id === undefined ? { op } : { op, id }
    }
  } else if (command === 'enable') {
    const { values } = args(rest, { engine: text, 'daily-tokens': text, json }, 0)
    return { op: command, engine: values.engine, dailyTokens: Number(values['daily-tokens']) }
  } else if (command === 'exclude' || command === 'include') {
    const {
      positionals: [scope, target],
    } = args(rest, { json }, 2)
    return { op: command, scope, target }
  } else if (command === 'status' || command === 'disable') {
    args(rest, { json }, 0)
    return { op: command }
  }
  throw new UsageError('Unknown Kibitzer command.')
}

export async function kibitzer(command: string | undefined, rest: string[], io: Io) {
  const request = KibitzerRequest.safeParse(parse(command, rest))
  if (!request.success) throw new UsageError('Check the Kibitzer command, target ID and single-line lesson fields.')
  const { result } = await call(
    io,
    'POST',
    '/kibitzer',
    z.object({ result: z.union([z.array(z.unknown()), z.record(z.string(), z.unknown())]) }),
    request.data,
    610000,
  )
  io.out(JSON.stringify(result, null, rest.includes('--json') ? 0 : 2) + '\n')
  return 0
}
