import {
  BoardPosition,
  TICKET_STATUSES,
  CLI_SESSION_STATUSES,
  CliHost,
  CliHostReport,
  CliSession,
  CliSessionDetail,
  CliSessionMark,
  CliWorktree,
  sessionMarkLine,
  type CliHostReport as Report,
} from '@pitter/protocol'
import * as z from 'zod'
import { args, required, filled, flat, json, noControl, text, UsageError } from './args.js'
import { call, CliError, connectionFile } from './client.js'
import { forward } from './forward.js'
import { here } from './here.js'
import { agentSessionId, type Io } from './io.js'

export const worktreeHelp = `  pitter worktree list [--host device] [--repo repository] [--json]
  pitter worktree status <ID> <todo|progress|review|done|none> [--host device] [--json]
  pitter worktree refs --host deviceID --repo repositoryID [--query text] [--json]
  pitter worktree merged --host deviceID [--json]
  pitter worktree current [--json]
  pitter worktree sweep [--host device] [--repo path]... [--older-than days] [--apply] [--json]
  pitter worktree-sweep [same options]`

const Hosts = z.object({ hosts: z.array(CliHost) })
const Worktrees = z.object({ hosts: z.array(CliHostReport), worktrees: z.array(CliWorktree) })
const Current = z.object({ worktree: CliWorktree })
/** ID under which the session that called this command appears in the list. null if unknown. */
const Self = z.string().nullable()
const Sessions = z.object({ hosts: z.array(CliHostReport), sessions: z.array(CliSession), self: Self })
const Details = z.object({
  hosts: z.array(CliHostReport),
  sessions: z.array(CliSessionDetail),
  self: Self,
  /** Records of stopping or closing by command. Older apps do not send them. */
  marks: z.array(CliSessionMark).optional(),
})

const unknown = (group: string, command: string | undefined) =>
  new UsageError(`Unknown ${group} command: ${command ?? '(none)'}`)

/** Two spaces between columns; an empty value is -. */
export const row = (cells: (string | null | undefined)[], mark = '') =>
  `${cells.map((c) => flat(c ?? '') || '-').join('  ')}${mark}\n`

export const fields = (list: [string, string | null][]) =>
  list.map(([k, v]) => `${k}: ${flat(v ?? '') || '-'}\n`).join('')

/** Devices missing from the result or cut short. Added after the list so that an empty result is not read as 'none'. */
export const notes = (hosts: Report[]) =>
  hosts
    .flatMap((h) => [
      ...(h.error ? [`! ${flat(h.name)}: ${flat(h.error)}\n`] : []),
      ...(h.truncated ? [`! ${flat(h.name)}: the list is long and only part of it was read.\n`] : []),
    ])
    .join('')

export const query = (q: Record<string, string | undefined>) => {
  const p = new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => e[1] !== undefined))
  return p.size ? `?${p}` : ''
}

export const print = (io: Io, asJson: boolean | undefined, data: unknown, human: () => string) =>
  io.out(asJson ? `${JSON.stringify(data)}\n` : human())

export async function host(command: string | undefined, argv: string[], io: Io): Promise<void> {
  if (command === 'forward') return forward(argv, io)
  if (command !== 'list') throw unknown('device', command)
  const { values } = args(argv, { json }, 0)
  const r = await call(io, 'GET', '/hosts', Hosts)
  print(
    io,
    values.json,
    r,
    () =>
      r.hosts.map((h) => row([h.name, h.state, h.appVersion, h.id], h.isLocal ? '  (this computer)' : '')).join('') ||
      'No devices.\n',
  )
}

export async function worktree(command: string | undefined, argv: string[], io: Io): Promise<void> {
  if ((command === 'refs' || command === 'merged' || command === 'status') && connectionFile(io))
    throw new CliError(`Run pitter worktree ${command} on the computer running Pitter.`)
  if (command === 'refs') {
    const { values } = args(argv, { host: text, repo: text, query: text, json }, 0)
    const filters = query({
      host: required('host', values.host),
      repo: required('repo', values.repo),
      query: values.query,
    })
    const schema = z.object({
      defaultRef: z.string().nullable(),
      refs: z.array(z.string()),
      projectRef: z.string().optional(),
      setupPolicy: z.string().optional(),
    })
    const data = await call(io, 'GET', '/git/refs' + filters, schema)
    return print(
      io,
      values.json,
      data,
      () =>
        fields([
          ['Default', data.defaultRef],
          ['Project', data.projectRef ?? null],
        ]) + data.refs.map((ref) => row([ref])).join(''),
    )
  }
  if (command === 'merged') {
    const { values } = args(argv, { host: text, json }, 0)
    const schema = z.array(
      z.object({
        worktreeId: z.string(),
        name: z.string(),
        repo: z.string(),
        branch: z.string(),
        pr: z.number().optional(),
        bytes: z.number().optional(),
      }),
    )
    const data = await call(io, 'GET', '/git/merged' + query({ host: required('host', values.host) }), schema)
    return print(
      io,
      values.json,
      data,
      () => data.map((w) => row([w.repo, w.name, w.branch, w.worktreeId])).join('') || 'No merged worktrees.\n',
    )
  }
  if (command === 'status') {
    const {
      values,
      positionals: [id, status],
    } = args(argv, { host: text, json }, 2)
    const parsed = z.enum(TICKET_STATUSES).or(z.literal('none')).safeParse(status)
    if (!parsed.success) throw new UsageError('Use todo, progress, review, done or none.')
    const list = await call(io, 'GET', `/worktrees${query({ host: filled('host', values.host) })}`, Worktrees)
    const matches = list.worktrees.filter((w) => w.id === id)
    if (matches.length !== 1) throw new UsageError('Choose one worktree by ID and --host.')
    const result = await call(io, 'POST', '/git/worktree-status', z.object({ position: BoardPosition.nullable() }), {
      host: matches[0]!.hostId,
      worktree: id,
      status: parsed.data === 'none' ? null : parsed.data,
    })
    return print(io, values.json, result, () => row([id, result.position?.status ?? 'none']))
  }
  if (command === 'list') {
    const { values } = args(argv, { host: text, repo: text, json }, 0)
    const r = await call(
      io,
      'GET',
      `/worktrees${query({ host: filled('host', values.host), repo: filled('repo', values.repo) })}`,
      Worktrees,
    )
    const line = (w: CliWorktree) => row([w.host, w.repo, w.name, w.branch, w.path, w.id])
    return print(io, values.json, r, () => (r.worktrees.map(line).join('') || 'No worktrees.\n') + notes(r.hosts))
  }
  if (command !== 'current') throw unknown('worktree', command)
  const { values } = args(argv, { json }, 0)
  const r = await call(io, 'GET', `/worktrees/current${query(await here(io.cwd))}`, Current)
  const w = r.worktree
  print(io, values.json, r, () =>
    fields([
      ['Device', w.host],
      ['Repository', w.repo],
      ['Name', w.name],
      ['Branch', w.branch],
      ['Path', w.path],
      ['ID', w.id],
    ]),
  )
}

export async function session(command: string | undefined, argv: string[], io: Io): Promise<void> {
  const me = agentSessionId(io.env)
  /** me: whether it is me. null if it is not known who I am. */
  const withMe = <T extends CliSession, H>({
    hosts,
    sessions,
    self,
  }: {
    hosts: H
    sessions: T[]
    self: string | null
  }) => ({
    hosts,
    sessions: sessions.map((s) => ({ ...s, me: self === null ? null : s.id === self })),
  })
  const mark = (s: { me: boolean | null }) => (s.me ? '  (me)' : '')
  if (command === 'list') {
    const { values } = args(argv, { host: text, worktree: text, status: text, json }, 0)
    if (values.status !== undefined && !CLI_SESSION_STATUSES.some((s) => s === values.status))
      throw new UsageError(`Unknown status: ${values.status}`)
    const q = query({
      host: filled('host', values.host),
      worktree: filled('worktree', values.worktree),
      status: values.status,
      me,
    })
    const r = withMe(await call(io, 'GET', `/sessions${q}`, Sessions))
    return print(
      io,
      values.json,
      r,
      () =>
        (r.sessions
          .map((s) => row([s.host, s.repo, s.workspace, s.agent, s.status, s.title, s.id], mark(s)))
          .join('') || 'No sessions.\n') + notes(r.hosts),
    )
  }
  if (command !== 'show') throw unknown('session', command)
  const { values, positionals } = args(argv, { host: text, json }, 1)
  const id = positionals[0]!
  if (!id.trim()) throw new UsageError('A session ID is required.')
  const path = `/sessions/${encodeURIComponent(id)}${query({ host: filled('host', values.host), me })}`
  const { marks = [], ...found } = await call(io, 'GET', path, Details)
  const r = { ...withMe(found), marks }
  print(
    io,
    values.json,
    r,
    () =>
      r.sessions
        .map(
          (s) =>
            fields([
              ['Title', s.title],
              ['Device', s.host],
              ['Repository', s.repo],
              ['Workspace', s.workspace],
              ['Worktree', s.worktreeId],
              ['Agent', s.agent],
              ['Kind', s.kind],
              ['Status', s.status],
            ]) +
            `ID: ${flat(s.id ?? '-')}${mark(s)}\n` +
            (s.lastMessage
              ? `\nLast answer (may be partial):\n${s.lastMessage
                  .split(/\r?\n/)
                  .map((l) => `  ${noControl(l)}`)
                  .join('\n')}\n`
              : ''),
        )
        .join('\n') +
      (marks.length
        ? `\nRecords of stopping or closing by command:\n${marks.map((m) => `  ${flat(sessionMarkLine(m))}\n`).join('')}`
        : '') +
      notes(r.hosts),
  )
}
