import { CliHost } from '@pitter/protocol'
import * as z from 'zod'
import { args, filled, integer, json, text, UsageError } from './args.js'
import { call, CliError, connectionFile } from './client.js'
import type { Io } from './io.js'
import { print, row } from './lookup.js'

const Report = z.object({
  rows: z.array(
    z.object({
      host: z.string(),
      id: z.string(),
      path: z.string(),
      action: z.enum(['KEEP', 'PRUNE', 'SWEEP', 'UNKNOWN']),
      reason: z.string(),
      result: z.unknown().optional(),
    }),
  ),
})
export function sweepHost(
  io: Io,
  host: string,
  apply: boolean,
  repos: string[],
  days: number,
  only?: { id: string; head: string },
) {
  return call(io, 'POST', '/git/sweep', Report, { host, cwd: io.cwd, repos, days, apply, only }, 600000)
}

export async function sweep(argv: string[], io: Io) {
  const { values: v } = args(
    argv,
    { host: text, repo: { ...text, multiple: true }, 'older-than': text, apply: json, json },
    0,
  )
  if (connectionFile(io)) throw new CliError('Run sweep on the Pitter computer.')
  const repos = v.repo ?? []
  for (const repo of repos) filled('repo', repo)
  const days = integer('older-than', v['older-than'], 0, 365000)
  const host = filled('host', v.host)
  const { hosts } = await call(io, 'GET', '/hosts', z.object({ hosts: z.array(CliHost) }))
  const selected = hosts.filter((h) => (host ? h.id === host || h.name === host : h.state === 'connected'))
  if (host && selected.length !== 1) throw new UsageError('Choose one known host by ID.')
  const rows: z.infer<typeof Report>['rows'] = []
  for (const h of selected) rows.push(...(await sweepHost(io, h.id, !!v.apply, repos, days)).rows)
  print(
    io,
    v.json,
    { apply: !!v.apply, rows },
    () => rows.map((r) => row([r.action, r.host, r.path, r.reason])).join('') || 'No worktrees.\n',
  )
  return rows.some((r) => r.action === 'UNKNOWN') ? 1 : 0
}
