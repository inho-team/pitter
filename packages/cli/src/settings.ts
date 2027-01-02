import * as z from 'zod'
import { args, json, text, UsageError } from './args.js'
import { call } from './client.js'
import type { Io } from './io.js'

export async function settings(command: string | undefined, argv: string[], io: Io) {
  const op = z.enum(['list', 'show', 'update', 'logs']).safeParse(command)
  if (!op.success) throw new UsageError('Choose list, show, update or logs.')
  const targeted = command === 'show' || command === 'update'
  const {
    values,
    positionals: [kind, id],
  } = args(argv, { json, ...(targeted ? { host: text } : {}) }, targeted ? 1 : 0, targeted ? 2 : 0)
  const host = values.host
  if (
    targeted &&
    (!kind ||
      !['bot', 'team', 'project', 'awake'].includes(kind) ||
      (kind === 'awake' ? id !== undefined : !id) ||
      (kind === 'project' ? !host : host !== undefined))
  )
    throw new UsageError('Choose bot ID, team ID, project ID --host HOST or awake.')
  let patch: unknown
  if (command === 'update') {
    const raw = await io.stdin()
    const parsed = z.record(z.string(), z.unknown())
    try {
      patch = parsed.refine((v) => Object.keys(v).length > 0).parse(JSON.parse(raw))
    } catch {
      throw new UsageError('Pass a nonempty JSON object on standard input.')
    }
  }
  const response = await call(
    io,
    'POST',
    '/settings',
    z.object({ result: z.unknown() }),
    { op: op.data, ...(targeted ? { target: { kind, id, host } } : {}), patch },
    610000,
  )
  io.out(JSON.stringify(response.result, null, values.json ? 0 : 2) + '\n')
  return 0
}

export const settingsHelp = `  pitter settings list [--json]
  pitter settings show (bot ID | team ID | project ID --host HOST | awake) [--json]
  pitter settings update (bot ID | team ID | project ID --host HOST | awake) [--json] (JSON patch on stdin, waits for approval)
  pitter settings logs [--json] (recent app logs, waits for approval)`
