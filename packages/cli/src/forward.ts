import { CliForward, CliForwardRequest, CliForwardStarted } from '@pitter/protocol'
import * as z from 'zod'
import { args, flat, integer, json, text, UsageError } from './args.js'
import { call, CliError, connectionFile, hold } from './client.js'
import type { Io } from './io.js'

const line = (f: CliForward) =>
  `127.0.0.1:${f.local} -> ${flat(f.host)}:${f.port}  expires ${new Date(f.expiresAt).toISOString()}  requests ${f.requests}\n`

export async function forward(argv: string[], io: Io) {
  if (connectionFile(io)) throw new CliError('Run host forward on the computer running Pitter.')
  const {
    values,
    positionals: [host, port],
  } = args(argv, { json, local: text, minutes: text }, 1, 2)
  if (host === 'list') {
    if (port !== undefined || values.local !== undefined || values.minutes !== undefined)
      throw new UsageError('Use host forward list [--json].')
    const result = await call(io, 'GET', '/forwards', z.object({ forwards: z.array(CliForward) }))
    io.out(values.json ? JSON.stringify(result) + '\n' : result.forwards.map(line).join('') || 'No active forwards.\n')
    return
  }
  const request = CliForwardRequest.safeParse({
    host,
    port: port && /^\d+$/.test(port) ? Number(port) : undefined,
    local: values.local === undefined ? undefined : integer('local', values.local, 0, 65535),
    minutes: integer('minutes', values.minutes, 15, 120),
  })
  if (!request.success) throw new UsageError('Provide a registered device and a port from 1 to 65535.')
  const lease = await hold(io, '/forwards', CliForwardStarted, request.data)
  const stop = () => lease.close()
  process.once('SIGINT', stop)
  try {
    io.out(values.json ? JSON.stringify(lease.first) + '\n' : lease.first.url + '\n' + line(lease.first))
    await lease.ended
  } finally {
    process.off('SIGINT', stop)
    stop()
  }
}
