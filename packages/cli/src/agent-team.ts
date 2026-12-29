import { TeamRequest } from '@pitter/protocol'
import * as z from 'zod'
import { args, bodyText, json, required, text, UsageError } from './args.js'
import { call, CliError } from './client.js'
import { agentSessionId, type Io } from './io.js'

export const teamHelp = `
  pitter agent-team start --member taskID [--member taskID ...] [--minutes 1..60] [--turns 1..100]
  pitter agent-team current
  pitter agent-team send RUN --to @lead|@all|taskID --body-file file|-
  pitter agent-team inbox RUN
  pitter agent-team ack RUN SEQUENCE
  pitter agent-team task create RUN --title title --body-file file|-
  pitter agent-team task list RUN
  pitter agent-team task claim RUN NUMBER
  pitter agent-team task update RUN NUMBER done|failed|released [--body-file file|-]
  pitter agent-team wrap|accept|decline|stop RUN
`
const reply = z.object({ result: z.union([z.record(z.string(), z.unknown()), z.array(z.unknown())]) })

function appliesSweep([group, command, ...rest]: string[]) {
  if (group === 'worktree-sweep') return command === '--apply' || rest.includes('--apply')
  return group === 'worktree' && command === 'sweep' && rest.includes('--apply')
}

export async function restrictTeamDelivery(argv: string[], io: Io) {
  const me = agentSessionId(io.env)
  if (!me) return
  const [group, command] = argv
  const restricted =
    (group === 'plan' && command === 'run') ||
    appliesSweep(argv) ||
    (group === 'tool' && command === 'run') ||
    (group === 'task' && command === 'gate' && argv.some((arg) => /^--answer(?:=|$)/.test(arg))) ||
    group === 'terminal' ||
    (group === 'session' && ['send', 'start', 'stop', 'close'].includes(command ?? '')) ||
    (group === 'task' && ['send', 'start', 'retry', 'group', 'drop', 'stop', 'close'].includes(command ?? ''))
  if (!restricted) return
  await requireOutsideTeam(io, me)
}

export async function requireOutsideTeam(io: Io, me: string) {
  const res = await call(io, 'POST', '/agent-team', z.object({ result: z.object({ id: z.uuid().nullable() }) }), {
    me,
    action: { op: 'current' },
  })
  if (res.result.id)
    throw new CliError('During a team run use the shared task list and inbox. Merge and push are unavailable.')
}
async function parse(raw: string[], io: Io) {
  const [cmd, ...rest] = raw
  if (cmd === 'start') {
    const { values: v } = args(
      rest,
      { member: { type: 'string', multiple: true }, minutes: text, turns: text, json },
      0,
    )
    return {
      op: 'start',
      members: v.member,
      limits: { maxWallClockMinutes: Number(v.minutes ?? 60), maxMemberTurns: Number(v.turns ?? 100) },
    }
  }
  if (cmd === 'task') {
    const [op, ...more] = rest
    if (op === 'create') {
      const {
        positionals: [id],
        values: v,
      } = args(more, { title: text, 'body-file': text, json }, 1)
      return {
        op,
        id,
        title: v.title,
        body: await bodyText(required('body-file', v['body-file']), io, 'Specify a task.'),
      }
    }
    if (op === 'update') {
      const {
        positionals: [id, n, state],
        values: v,
      } = args(more, { 'body-file': text, json }, 3)
      return {
        op,
        id,
        task: Number(n),
        state,
        ...(v['body-file'] ? { result: await bodyText(v['body-file'], io, 'Specify a result.') } : {}),
      }
    }
    const {
      positionals: [id, n],
    } = args(more, { json }, op === 'claim' ? 2 : 1)
    if (op === 'claim') return { op, id, task: Number(n) }
    if (op === 'list') return { op, id }
    throw new UsageError('Unknown shared task command.')
  }
  if (cmd === 'send') {
    const {
      positionals: [id],
      values: v,
    } = args(rest, { to: text, 'body-file': text, json }, 1)
    return {
      op: cmd,
      id,
      to: v.to,
      body: await bodyText(required('body-file', v['body-file']), io, 'Specify a message.'),
    }
  }
  if (cmd === 'current') {
    args(rest, { json }, 0)
    return { op: cmd }
  }
  const {
    positionals: [id, n],
  } = args(rest, { json }, cmd === 'ack' ? 2 : 1)
  if (cmd === 'ack') return { op: cmd, id, seq: Number(n) }
  if (cmd === 'accept' || cmd === 'decline') return { op: 'answer', id, accept: cmd === 'accept' }
  if (cmd === 'inbox' || cmd === 'wrap' || cmd === 'stop') return { op: cmd, id }
  throw new UsageError('Unknown team run command.')
}
export async function agentTeam(argv: string[], io: Io) {
  const q = TeamRequest.safeParse({ me: agentSessionId(io.env), action: await parse(argv, io) })
  if (!q.success) throw new UsageError('Check team run arguments and limits.')
  const response = await call(io, 'POST', '/agent-team', reply, q.data, 40000)
  io.out(JSON.stringify(response.result) + '\n')
  return 0
}
