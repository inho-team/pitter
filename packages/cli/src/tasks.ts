import {
  cleanStop,
  CLI_WAIT_SLICE_MS,
  CliTask,
  CliTaskSent,
  CliTaskStarted,
  CliTaskStopped,
  type CliTaskState,
} from '@pitter/protocol'
import * as z from 'zod'
import {
  agentId,
  args,
  bodyText,
  filled,
  flat,
  integer,
  json,
  noControl,
  requestId,
  required,
  text,
  UsageError,
} from './args.js'
import { call } from './client.js'
import { here } from './here.js'
import { fields, print, query, row } from './lookup.js'
import {
  common,
  message,
  post,
  READ_MS,
  SEND_MS,
  START_MS,
  WAIT_DEFAULT_S,
  WAIT_MARGIN_MS,
  WAIT_MAX_S,
} from './messages.js'
import { reporting, type Report } from './program-status.js'
import { agentSessionId, type Io } from './io.js'

const Started = z.object({ started: CliTaskStarted })
const One = z.object({ task: CliTask })
const Many = z.object({ tasks: z.array(CliTask) })
const Waited = z.object({ task: CliTask, timedOut: z.boolean() })
const Stopped = CliTaskStopped

/** Waits as long as creating a new worktree takes (200 seconds). */
const FRESH_MS = 280_000
/** Adds some margin to the time the server takes to confirm the stop (10 seconds). */
const STOP_MS = 40_000
const flag = { type: 'boolean' } as const

const STATE: Record<CliTaskState, string> = {
  waiting: 'waiting',
  blocked: 'blocked',
  starting: 'starting',
  working: 'working',
  done: 'done',
  not_done: 'not done',
  question: 'question',
  stopped: 'stopped without a result line',
  failed: 'turn failed',
  closed: 'session closed',
  dropped: 'no longer waiting',
  halted: 'stopped',
  retried: 'handed out again',
}
const HELD = 'not reported to the chat yet'

const stateOf = (t: CliTask) =>
  t.state !== 'working' || t.now === 'ok'
    ? STATE[t.state]
    : t.now === 'attention'
      ? 'waiting for a person'
      : 'could not check'

/** Work that was interrupted while starting. The app does not continue it, so the caller is told to run again with the same request. */
const resume = (t: CliTask) =>
  t.state === 'starting' && t.terminal
    ? 'Check delivery in the terminal. Do not resend automatically.\n'
    : t.state === 'starting'
      ? `! ${t.id}: still starting, or interrupted while starting. Run the same task start command again with --retry ${t.id.slice(3)}.\n`
      : ''

function taskPath(id: string, rest = ''): string {
  if (!/^tk_[\w-]+$/.test(id)) throw new UsageError(`Not a task ID: ${id}`)
  return `/tasks/${id}${rest}`
}

/** The calling chat. The server decides whether it is the chat that handed out the work. */
const me = (io: Io) => ({ me: agentSessionId(io.env) })

const place = (t: CliTask): [string, string][] => [
  ['Device', t.host],
  ['Worktree', `${t.worktreeId ?? '-'}${t.made ? ' (newly created)' : ''}`],
]

function sequenceFields(t: CliTask): [string, string][] {
  const out: [string, string][] = []
  if (t.group) out.push(['Group', t.group])
  if (t.after) out.push(['After', t.after])
  if (t.ticket) out.push(['Ticket', t.ticket])
  if (t.gate) out.push([t.gate.question, t.gate.answer ?? t.gate.options.join(' / ')])
  return out
}
/** How the earlier tries of this work went. Nothing is printed while none of them failed. */
function failedTries(t: CliTask): [string, string][] {
  if (!t.failures) return []
  const since = t.reopened ? ' since the user asked to try again' : ''
  const stop = t.circuitBroken ? ' Pitter stopped here. Only the user can ask for another try.' : ''
  return [['Failed tries', `${t.failures} in a row${since}.${stop}`]]
}
function detail(t: CliTask): string {
  const head = fields([
    ['Title', t.title],
    ['Task', t.id],
    ['State', stateOf(t)],
    ...place(t),
    ...sequenceFields(t),
    ['Agent', t.agent],
    ...(t.effort ? ([['Effort', t.effort]] as [string, string][]) : []),
    ['Session', `${t.sessionId}${t.chatClosed ? ' (chat closed)' : ''}`],
    ...(t.retryOf ? ([['Previous task', t.retryOf]] as [string, string][]) : []),
    ...(t.retriedBy ? ([['Handed out again as', t.retriedBy]] as [string, string][]) : []),
    ...failedTries(t),
  ])
  if (!t.news) return head + resume(t)
  const { state, answer, cut, held } = t.news
  return (
    `${head}\nLatest news: ${STATE[state]}${held ? ` (${HELD})` : ''}\n` +
    (answer ?? '')
      .split(/\r?\n/)
      .map((l) => (answer ? `  ${noControl(l)}\n` : ''))
      .join('') +
    (cut
      ? `! The answer is long, so only the beginning is included. Read the rest with pitter session read ${flat(t.sessionId)}.\n`
      : '')
  )
}

function gateInput(gate?: string, option?: string[]) {
  if (!!gate !== !!option || (option?.length ?? 2) < 2)
    throw new UsageError('Use --gate with at least two --option values.')
  return gate ? { gate: { question: gate, options: option } } : {}
}
async function start(argv: string[], io: Io): Promise<0> {
  const { values } = args(
    argv,
    {
      terminal: text,
      gate: text,
      option: { type: 'string', multiple: true } as const,
      after: text,
      group: text,
      nested: flag,
      ticket: text,
      agent: text,
      pinned: flag,
      title: text,
      worktree: text,
      new: text,
      from: text,
      base: text,
      model: text,
      effort: text,
      ...common,
    },
    0,
  )
  const agent = agentId(required('agent', values.agent))
  const title = required('title', values.title)
  const worktreeId = filled('worktree', values.worktree)
  const name = filled('new', values.new)
  const from = filled('from', values.from)
  const base = filled('base', values.base)
  const model = filled('model', values.model)
  const effort = filled('effort', values.effort)
  if (effort !== undefined && model === undefined) throw new UsageError('Use --effort together with --model.')
  if (name !== undefined && worktreeId !== undefined)
    throw new UsageError('--new and --worktree cannot be used together.')
  if (name === undefined && (from ?? base) !== undefined)
    throw new UsageError('Use --from and --base together with --new.')
  if (values.host !== undefined && (worktreeId ?? from) === undefined)
    throw new UsageError("Use --host only when --worktree or --from gives that device's worktree.")
  const input = {
    ...gateInput(values.gate, values.option),
    ...(await message(values, io)),
    terminal: values.terminal,
    after: values.after,
    group: values.group,
    nested: values.nested,
    ticket: values.ticket,
    agent,
    ...(values.pinned ? { pinned: true } : {}),
    title,
    ...(model === undefined ? {} : { model }),
    ...(effort === undefined ? {} : { effort }),
    ...(worktreeId === undefined ? {} : { worktreeId }),
    ...(name === undefined
      ? {}
      : { fresh: { name, ...(from === undefined ? {} : { from }), ...(base === undefined ? {} : { base }) } }),
  }
  const r = await reporting(io, values.json, () =>
    post(io, '/tasks', Started, input, {
      timeoutMs: name === undefined ? START_MS : FRESH_MS,
      again: values.retry !== undefined,
      check: 'pitter task list --all',
      told: true,
    }),
  )
  print(io, values.json, r, () => startedText(r.started))
  return 0
}

function startedText({ task: t, tell, left, setupSkipped, baseChanged }: CliTaskStarted): string {
  if (t.state === 'waiting' || t.state === 'blocked') return detail(t)
  return (
    (tell === 'chat'
      ? 'Handed out: the result will be reported to this chat when it ends. You do not have to wait.\n'
      : `Handed out: this chat cannot be notified. Wait with pitter task wait ${t.id}.\n`) +
    fields([['Task', t.id], ...place(t), ['Session', t.sessionId]]) +
    (left === null
      ? '! Could not check whether there are uncommitted changes.\n'
      : left > 0
        ? `! The new worktree does not have ${left} uncommitted change(s).\n`
        : '') +
    (setupSkipped
      ? '! The setup script was not run. It may be turned off in the repository settings or need approval in Pitter.\n'
      : '') +
    (baseChanged ? '! It branched from a different base than requested. Check the branch.\n' : '')
  )
}

async function list(argv: string[], io: Io): Promise<0> {
  const { values } = args(argv, { all: flag, json }, 0)
  const r = await call(
    io,
    'GET',
    `/tasks${query({ all: values.all ? '1' : undefined, ...me(io) })}`,
    Many,
    undefined,
    READ_MS,
  )
  const line = (t: CliTask) => row([t.id, stateOf(t), t.host, t.title], t.news?.held ? `  (${HELD})` : '')
  print(io, values.json, r, () => r.tasks.map((t) => line(t) + resume(t)).join('') || 'No tasks were handed out.\n')
  return 0
}

async function show(argv: string[], io: Io): Promise<0> {
  const { values, positionals } = args(argv, { json }, 1)
  const r = await call(io, 'GET', taskPath(positionals[0]!), One)
  print(io, values.json, r, () => detail(r.task))
  return 0
}

/** Status to report to the terminal. The server does not tell what it is waiting for. */
const waitingNow = (t: CliTask): Parameters<Report>[0] | undefined =>
  t.now === 'attention' ? { state: 'blocked' } : undefined

/** The final status to report to the terminal. Running out of time is not a failure, so it is only cleared. */
function ended({ task: t, timedOut }: z.infer<typeof Waited>): Parameters<Report>[0] {
  if (timedOut) return waitingNow(t) ?? { state: 'clear' }
  if (t.state === 'question') return { state: 'blocked', kind: 'question' }
  return { state: t.state === 'done' ? 'done' : 'error' }
}

/** 0 only when the agent said it finished. */
async function wait(argv: string[], io: Io): Promise<0 | 1> {
  const { values, positionals } = args(argv, { timeout: text, json }, 1)
  const path = taskPath(positionals[0]!, '/wait')
  let left = integer('timeout', values.timeout, WAIT_DEFAULT_S, WAIT_MAX_S) * 1000
  const deadline = io.now() + left
  const poll = async (report: Report) => {
    for (;;) {
      const timeoutMs = Math.min(Math.ceil(left), CLI_WAIT_SLICE_MS)
      const r = await call(io, 'POST', path, Waited, { ...me(io), timeoutMs }, timeoutMs + WAIT_MARGIN_MS)
      left = deadline - io.now()
      if (!r.timedOut || left < 1000) return r
      report(waitingNow(r.task) ?? { state: 'working' })
    }
  }
  const r = await reporting(io, values.json, poll, ended)
  print(io, values.json, r, () => (r.timedOut ? late(r.task) : detail(r.task)))
  return !r.timedOut && r.task.state === 'done' ? 0 : 1
}

const late = (t: CliTask) =>
  t.state === 'starting'
    ? `Timed out: ${stateOf(t)}.\n${resume(t)}`
    : `Timed out: ${stateOf(t)}. ${
        t.now === 'attention'
          ? 'The agent is waiting for an approval or an answer. Tell the user.'
          : 'Do not hand it out again. Wait again with the same command.'
      }\n`

async function send(argv: string[], io: Io): Promise<0> {
  const { 'body-file': bodyFile, retry } = common
  const { values, positionals } = args(argv, { 'body-file': bodyFile, interrupt: flag, retry, json }, 1)
  const path = taskPath(positionals[0]!, '/messages')
  const input = { ...(await message(values, io)), ...(values.interrupt ? { interrupt: true } : {}) }
  const r = await post(io, path, CliTaskSent, input, {
    timeoutMs: values.interrupt ? STOP_MS + SEND_MS : SEND_MS,
    again: values.retry !== undefined,
    check: 'the assigned session',
  })
  const t = r.task
  const how = r.interrupt ? 'Stopped the turn and sent' : 'Sent more'
  print(io, values.json, r, () => `${how}: ${flat(t.title)}\nTask: ${t.id}\nState: ${stateOf(t)}\n`)
  return 0
}

async function drop(argv: string[], io: Io): Promise<0> {
  const { values, positionals } = args(argv, { json }, 1)
  const r = await call(io, 'POST', taskPath(positionals[0]!, '/drop'), One, me(io), READ_MS)
  const t = r.task
  print(
    io,
    values.json,
    r,
    () =>
      `No longer waiting: ${flat(t.title)}\nTask: ${t.id}\nThe agent and the worktree stay as they are (session ${flat(t.sessionId)}).\n`,
  )
  return 0
}

/** 0 only when the stop was confirmed. */
async function stop(argv: string[], io: Io): Promise<0 | 1> {
  const { values, positionals } = args(argv, { json }, 1)
  const r = await call(io, 'POST', taskPath(positionals[0]!, '/stop'), Stopped, me(io), STOP_MS)
  const t = r.task
  const head = {
    halted: `Stopped: ${flat(t.title)}\n`,
    idle: `No turn to stop: ${flat(t.title)}\n`,
    settled: `The turn ended before the stop: ${flat(t.title)}\n`,
    unconfirmed: `Sent the stop, but could not confirm that it stopped: ${flat(t.title)}\n`,
  }[r.outcome]
  print(
    io,
    values.json,
    r,
    () =>
      `${head}Task: ${t.id}\nState: ${stateOf(t)}\n` +
      (r.outcome === 'unconfirmed'
        ? `Stop it again with the same command, or check with pitter session read ${flat(t.sessionId)}.\n`
        : t.state === 'halted'
          ? `The chat and the worktree stay as they are (session ${flat(t.sessionId)}). Continue with pitter task send, or hand it out again with pitter task retry.\n`
          : '') +
      (r.queued ? '! The last text sent is still queued. It will also run when the next text is sent.\n' : ''),
  )
  return r.outcome === 'unconfirmed' ? 1 : 0
}

async function close(argv: string[], io: Io): Promise<0> {
  const { values, positionals } = args(argv, { json }, 1)
  const r = await call(io, 'POST', taskPath(positionals[0]!, '/close'), One, me(io), SEND_MS)
  const t = r.task
  print(
    io,
    values.json,
    r,
    () =>
      `Chat closed: ${flat(t.title)}\nTask: ${t.id}\nThe worktree and the conversation history stay as they are (${flat(t.worktreeId ?? '-')}).\n`,
  )
  return 0
}

async function retry(argv: string[], io: Io): Promise<0> {
  const { values, positionals } = args(
    argv,
    { agent: text, model: text, effort: text, 'body-file': text, reopen: flag, retry: text, json },
    1,
  )
  const path = taskPath(positionals[0]!, '/retry')
  const agent = filled('agent', values.agent)
  const model = filled('model', values.model)
  const effort = filled('effort', values.effort)
  const file = filled('body-file', values['body-file'])
  const session = agentSessionId(io.env)
  const input = {
    requestId: values.retry === undefined ? io.uuid() : requestId(values.retry),
    ...(file === undefined ? {} : { body: await bodyText(file, io, 'The body is empty, so nothing was handed out.') }),
    ...(agent === undefined ? {} : { agent: agentId(agent) }),
    ...(model === undefined ? {} : { model }),
    ...(effort === undefined ? {} : { effort }),
    ...(values.reopen ? { reopen: true } : {}),
    from: { ...(session ? { me: session } : {}), here: await here(io.cwd) },
  }
  const r = await reporting(io, values.json, () =>
    post(io, path, Started, input, {
      timeoutMs: START_MS,
      again: values.retry !== undefined,
      check: 'pitter task list --all',
      told: true,
    }),
  )
  print(io, values.json, r, () => `Again: ${startedText(r.started)}Previous task: ${positionals[0]!}\n`)
  return 0
}

async function gate(argv: string[], io: Io): Promise<0> {
  const { values, positionals } = args(argv, { answer: text, json }, 1)
  const path = taskPath(positionals[0]!)
  const r = values.answer
    ? await call(io, 'POST', path + '/gate', One, { ...me(io), answer: values.answer })
    : await call(io, 'GET', path, One)
  print(io, values.json, r, () => detail(r.task))
  return 0
}
async function note(argv: string[], io: Io): Promise<0> {
  const { values, positionals } = args(argv, { text, json }, 1)
  const r = await call(io, 'POST', taskPath(positionals[0]!, '/notes'), One, {
    ...me(io),
    text: required('text', values.text),
  })
  print(io, values.json, r, () => 'Note saved.\n')
  return 0
}
async function inbox(argv: string[], io: Io): Promise<0> {
  const { values, positionals } = args(argv, { json }, 1)
  const r = await call(io, 'GET', taskPath(positionals[0]!), One)
  print(
    io,
    values.json,
    r,
    () =>
      r.task.history?.map((n) => new Date(n.at).toISOString() + ' ' + noControl(n.text) + '\n').join('') ||
      'No news.\n',
  )
  return 0
}
async function group(argv: string[], io: Io): Promise<0 | 1> {
  const { values, positionals } = args(argv, { json, 'body-file': text, interrupt: flag }, 1)
  const sending = values['body-file'] !== undefined
  if (values.interrupt && !sending) throw new UsageError('Use --interrupt with --body-file.')
  const { tasks } = await call(io, 'GET', '/tasks' + query({ ...me(io), all: sending ? undefined : '1' }), Many)
  const rows = tasks.filter((t) => t.group === positionals[0]).reverse()
  if (!sending) {
    print(io, values.json, { tasks: rows }, () => rows.map(detail).join('\n') || 'No tasks.\n')
    return 0
  }
  const msg = await message(values, io)
  const results: { id: string; requestId: string; sent: boolean }[] = []
  for (const t of rows) {
    if (t.terminal || !['question', 'working'].includes(t.state) || t.now !== 'ok') continue
    const requestId = io.uuid()
    try {
      if (values.interrupt && t.state === 'working') {
        const r = await call(io, 'POST', taskPath(t.id, '/stop'), Stopped, me(io), STOP_MS)
        if (!cleanStop(r)) throw new Error('Interrupt unconfirmed.')
      }
      await call(io, 'POST', taskPath(t.id, '/messages'), One, { ...msg, requestId }, SEND_MS)
      results.push({ id: t.id, requestId, sent: true })
    } catch {
      results.push({ id: t.id, requestId, sent: false })
    }
  }
  print(
    io,
    values.json,
    { results },
    () =>
      results.map((r) => r.id + ' ' + (r.sent ? 'sent' : 'check before retry ' + r.requestId) + '\n').join('') ||
      'No available recipients.\n',
  )
  return results.length && results.every((x) => x.sent) ? 0 : 1
}
const COMMANDS = new Map(
  Object.entries({ note, gate, group, inbox, start, list, show, wait, send, drop, stop, close, retry }),
)

/** Commands that hand work to another agent. */
export async function task(command: string | undefined, argv: string[], io: Io): Promise<0 | 1> {
  const found = COMMANDS.get(command ?? '')
  if (!found) throw new UsageError(`Unknown task command: ${command ?? '(none)'}`)
  return await found(argv, io)
}
