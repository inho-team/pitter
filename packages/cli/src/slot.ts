import * as z from 'zod'
import { args, json, UsageError } from './args.js'
import { call } from './client.js'
import type { Io } from './io.js'

export const slotHelp = `  pitter slot status [--json]
  pitter slot queue [--json]
  pitter slot cancel <request ID> [--json]`

export async function slot(op: string | undefined, rest: string[], io: Io) {
  if (op !== 'status' && op !== 'queue' && op !== 'cancel') throw new UsageError('Choose slot status, queue or cancel.')
  const { values, positionals } = args(rest, { json }, op === 'cancel' ? 1 : 0)
  const { result } = await call(
    io,
    'POST',
    '/slots',
    z.object({ result: z.record(z.string(), z.unknown()) }),
    { op, id: positionals[0] },
    610000,
  )
  io.out(JSON.stringify(result, null, values.json ? 0 : 2) + '\n')
  return 0
}
