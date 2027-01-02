import {
  CLI_TERMINAL_DRAFT_MS,
  resumeArgv,
  CLI_TERMINAL_READ_MAX,
  CLI_TERMINAL_WAIT_MAX,
  CliTerminalWait,
  CliTerminalWaitResult,
  CliHostReport,
  CliTerminal,
  CliTerminalClosed,
  CliTerminalMade,
  CliTerminalRead,
  type CliTerminalCreate,
  type CliTerminalSend,
} from '@pitter/protocol'
import { createHmac } from 'node:crypto'
import * as z from 'zod'
import { args, filled, flat, integer, json, noControl, requestId, required, text, UsageError } from './args.js'
import { call, CliError, OutcomeUnknown } from './client.js'
import { notes, print, query, row } from './lookup.js'
import type { Io } from './io.js'

const List = z.object({ hosts: z.array(CliHostReport), terminals: z.array(CliTerminal) })
const Made = z.object({ made: CliTerminalMade })
const Output = z.object({ output: CliTerminalRead })
const Ok = z.object({ ok: z.literal(true), waitedMs: z.int().nonnegative().optional() })
const Closed = z.object({ closed: CliTerminalClosed })

// Set longer than the time the server takes to find the target (7 seconds), check the agent (15 seconds) and wait for the device's answer (30 seconds).
// If it were shorter, input could arrive after the command gave up.
const CHANGE_MS = 60_000
const READ_MS = 30_000
const READ_DEFAULT = 50
const flag = { type: 'boolean' } as const

/** One line of text. In a terminal, control characters become other keys. */
function oneLine(name: string, value: string | undefined): string | undefined {
  if (value === '') throw new UsageError(`--${name} is empty.`)
  if (value !== undefined && /\p{Cc}/u.test(value))
    throw new UsageError(`--${name} cannot contain line breaks or control characters.`)
  return value
}

function terminalPath(id: string, rest: string): string {
  if (!id.trim()) throw new UsageError('A terminal ID is required.')
  return `/terminals/${encodeURIComponent(id)}/${rest}`
}

const hostOf = (value: string | undefined) => {
  const host = filled('host', value)
  return host === undefined ? {} : { host }
}

async function list(argv: string[], io: Io): Promise<0> {
  const { values } = args(argv, { host: text, worktree: text, json }, 0)
  const q = query({ host: filled('host', values.host), worktree: filled('worktree', values.worktree) })
  const r = await call(io, 'GET', `/terminals${q}`, List, undefined, READ_MS)
  const mark = (t: CliTerminal) =>
    (t.made ? '  (Pitter)' : '') + (t.agent === null ? '  (could not check the agent)' : t.agent ? '  (agent)' : '')
  const line = (t: CliTerminal) => {
    const details = t.program || t.cwd ? [t.program, t.cwd] : []
    return row([t.host, t.repo, t.workspace, t.title, t.id, ...details], mark(t))
  }
  print(io, values.json, r, () => (r.terminals.map(line).join('') || 'No terminals.\n') + notes(r.hosts))
  return 0
}

async function create(argv: string[], io: Io): Promise<0> {
  const { values } = args(
    argv,
    { worktree: text, title: text, agent: text, command: text, host: text, retry: text, json },
    0,
  )
  const title = oneLine('title', filled('title', values.title))
  const command = oneLine('command', filled('command', values.command))
  const agent = oneLine('agent', filled('agent', values.agent))
  if (agent && command) throw new UsageError('Use --agent without --command.')
  const retry = values.retry !== undefined
  // Decided before sending, so that the same request can be repeated even if the response is lost.
  const input: CliTerminalCreate = {
    worktreeId: required('worktree', values.worktree),
    requestId: values.retry === undefined ? io.uuid() : requestId(values.retry),
    retry,
    ...(title === undefined ? {} : { title }),
    ...(agent ? { agent } : {}),
    ...(command === undefined ? {} : { command }),
    ...hostOf(values.host),
  }
  let r
  try {
    r = await call(io, 'POST', '/terminals', Made, input, CHANGE_MS)
  } catch (e) {
    const again = `Check first with pitter terminal list. If it is not there, run the same command again with --retry ${input.requestId}.`
    const details = { check: ['pitter terminal list'], retry: input.requestId }
    if (e instanceof OutcomeUnknown)
      throw new CliError(`${e.message} It is unknown whether it was created. ${again}`, 'outcome_unknown', details)
    // A device error may also have come after the terminal was started.
    if (e instanceof CliError && (retry || e.code === 'device_error'))
      throw new CliError(`${e.message} The terminal may have been created. ${again}`, 'outcome_unknown', details)
    throw e
  }
  const m = r.made
  print(
    io,
    values.json,
    r,
    () =>
      `Created: the terminal is open.\nDevice: ${flat(m.host)}\nTerminal: ${flat(m.id)}\nRequest ID: ${m.requestId}\n`,
  )
  return 0
}

async function read(argv: string[], io: Io): Promise<0> {
  const { values, positionals } = args(argv, { limit: text, screen: flag, history: flag, host: text, json }, 1)
  if (values.screen && values.history) throw new UsageError('Choose either --screen or --history.')
  const q = query({
    limit: String(integer('limit', values.limit, READ_DEFAULT, CLI_TERMINAL_READ_MAX)),
    screen: values.screen ? '1' : undefined,
    history: values.history ? '1' : undefined,
    host: filled('host', values.host),
  })
  const r = await call(io, 'GET', terminalPath(positionals[0]!, `output${q}`), Output, undefined, READ_MS)
  const o = r.output
  print(
    io,
    values.json,
    r,
    () =>
      (o.limited ? '! The beginning is missing.\n' : '') +
      (o.screenUnavailable ? '! Could not read the screen, so this is the accumulated output.\n' : '') +
      (o.lines.map((l) => `${noControl(l)}\n`).join('') || 'No output.\n'),
  )
  return 0
}

async function wait(argv: string[], io: Io): Promise<0 | 1> {
  const { values, positionals } = args(
    argv,
    { for: text, regex: flag, screen: flag, ended: flag, state: text, timeout: text, host: text, json },
    1,
  )
  const input = CliTerminalWait.safeParse({
    pattern: values.for,
    regex: values.regex,
    screen: values.screen,
    ended: values.ended,
    state: values.state,
    timeout: integer('timeout', values.timeout, 120, CLI_TERMINAL_WAIT_MAX),
    ...hostOf(values.host),
  })
  if (!input.success) throw new UsageError(input.error.issues[0]!.message)
  const result = await call(
    io,
    'POST',
    terminalPath(positionals[0]!, 'wait'),
    CliTerminalWaitResult,
    input.data,
    input.data.timeout * 1000 + READ_MS,
  )
  print(
    io,
    values.json,
    result,
    () =>
      (result.output ? result.output.split('\n').map(noControl).join('\n') + '\n' : '') +
      (result.state ? 'State: ' + result.state + '\n' : '') +
      (result.exitCode === undefined ? '' : 'Exit code: ' + result.exitCode + '\n') +
      (result.matched ? 'Matched' : result.timedOut ? 'Timed out' : 'Terminal ended before a match') +
      ' after ' +
      result.waitedMs +
      ' ms.\n',
  )
  return result.matched ? 0 : 1
}

async function send(argv: string[], io: Io): Promise<0> {
  const { values, positionals } = args(
    argv,
    { text, enter: flag, interrupt: flag, 'no-wait': flag, host: text, json },
    1,
  )
  const typed = oneLine('text', values.text)
  const enter = values.enter ?? false
  const interrupt = values.interrupt ?? false
  if (interrupt && (enter || typed !== undefined)) throw new UsageError('--interrupt cannot be used with other input.')
  if (!interrupt && !enter && typed === undefined)
    throw new UsageError('One of --text, --enter or --interrupt is required.')
  const id = positionals[0]!
  const input: CliTerminalSend = {
    ...(typed === undefined ? {} : { text: typed }),
    enter,
    interrupt,
    ...(values['no-wait'] ? { wait: false } : {}),
    ...hostOf(values.host),
  }
  try {
    const r = await call(io, 'POST', terminalPath(id, 'input'), Ok, input, CHANGE_MS + CLI_TERMINAL_DRAFT_MS)
    print(io, values.json, r, () => 'Typed. Check the result with pitter terminal read.\n')
    return 0
  } catch (e) {
    if (!(e instanceof OutcomeUnknown)) throw e
    throw new CliError(
      `${e.message} It is unknown whether it was typed. Do not send it again. Check with pitter terminal read ${id}.`,
      'outcome_unknown',
      { check: [`pitter terminal read ${id}`] },
    )
  }
}

/** 0 only when the program inside also ended. */
async function close(argv: string[], io: Io): Promise<0 | 1> {
  const { values, positionals } = args(argv, { host: text, json }, 1)
  try {
    const path = terminalPath(positionals[0]!, 'close')
    const r = await call(io, 'POST', path, Closed, hostOf(values.host), CHANGE_MS)
    const { stopped } = r.closed
    print(io, values.json, r, () =>
      stopped ? 'Closed.\n' : 'Closed, but could not confirm that the program inside ended.\n',
    )
    return stopped ? 0 : 1
  } catch (e) {
    if (!(e instanceof OutcomeUnknown)) throw e
    throw new CliError(
      `${e.message} It is unknown whether it was closed. Check with pitter terminal list.`,
      'outcome_unknown',
      { check: ['pitter terminal list'] },
    )
  }
}

async function report(argv: string[], io: Io): Promise<0> {
  const { positionals } = args(argv, {}, 2)
  const command = resumeArgv(positionals[0]!, positionals[1]!)
  const key = io.env.PITTER_RESUME_KEY
  if (!command || !io.tty || !key || !/^[a-f0-9]{64}$/.test(key))
    throw new UsageError('Expected a Claude or Codex session ID in a Pitter daemon terminal.')
  const payload = JSON.stringify([io.now(), command])
  const mac = createHmac('sha256', key).update(payload).digest('hex')
  io.err(`\x1b]7577;${mac};${payload}\x07`)
  return 0
}
const COMMANDS = new Map(Object.entries({ report, list, create, read, wait, send, close }))

export async function terminal(command: string | undefined, argv: string[], io: Io): Promise<0 | 1> {
  const found = COMMANDS.get(command ?? '')
  if (!found) throw new UsageError(`Unknown terminal command: ${command ?? '(none)'}`)
  return await found(argv, io)
}
