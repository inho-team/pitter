import { EvidenceInput, Goal, GoalProgress, GoalStart, goalMarkdown, parseGoalDraft } from '@pitter/protocol'
import * as z from 'zod'
import { args, bodyText, integer, json, required, text, UsageError, flat } from './args.js'
import { call, CliError } from './client.js'
import type { Io } from './io.js'

export async function goal(command: string | undefined, argv: string[], io: Io) {
  const show = (g: Goal, asJson?: boolean) => io.out((asJson ? JSON.stringify(g) : goalMarkdown(g)) + '\n')
  try {
    if (command === 'list') {
      await listGoals(argv, io)
    } else if (command === 'start') {
      const { values: v } = args(argv, { file: text, member: text, ticket: text, worktree: text, json }, 0)
      const draft = parseGoalDraft(await bodyText(required('file', v.file), io, 'Provide a goal draft.'))
      const input = GoalStart.safeParse({
        ...draft,
        owner: v.member === undefined ? { assistant: true } : { memberId: v.member },
        ticket: v.ticket,
        worktreeId: v.worktree,
      })
      if (!input.success)
        throw new UsageError('Provide a Markdown # title and at least one listed step under ## Steps.')
      show(await call(io, 'POST', '/goals', Goal, input.data), v.json)
    } else if (command === 'step' || command === 'evidence') {
      const { values: v, positionals: p } = args(
        argv,
        { json, status: text, note: text, kind: text, ref: text, digest: text },
        2,
      )
      const n = integer('step', p[1], 0, 100)
      const path = goalPath(p[0]!) + '/steps/' + n
      const { json: asJson, ...fields } = v
      const input = (command === 'step' ? GoalProgress : EvidenceInput).safeParse(fields)
      if (!input.success) throw new UsageError('Check the goal status or evidence kind and reference.')
      show(await call(io, 'POST', path + (command === 'evidence' ? '/evidence' : ''), Goal, input.data), asJson)
    } else if (command === 'show' || command === 'resume' || command === 'verify') {
      const { values, positionals } = args(argv, { json }, 1)
      const path = goalPath(positionals[0]!)
      if (command === 'resume') {
        const brief = await call(io, 'GET', path + '/resume', z.object({ markdown: z.string() }))
        io.out((values.json ? JSON.stringify(brief) : brief.markdown) + '\n')
      } else
        show(
          command === 'verify'
            ? await call(io, 'POST', path + '/verify', Goal, {}, 60000)
            : await call(io, 'GET', path, Goal),
          values.json,
        )
    } else throw new UsageError('Choose start, list, show, step, evidence, verify or resume.')
  } catch (e) {
    if (e instanceof CliError && e.code === 'bad_request') throw new UsageError(e.message)
    throw e
  }
  return 0
}
function goalPath(id: string) {
  if (!/^[\w-]+$/.test(id)) throw new UsageError('Invalid goal ID.')
  return '/goals/' + id
}

async function listGoals(argv: string[], io: Io) {
  const { values } = args(argv, { json }, 0)
  const all = await call(io, 'GET', '/goals', Goal.array())
  io.out(
    (values.json
      ? JSON.stringify(all)
      : all.map((g) => [g.id, g.status, flat(g.title)].join('  ')).join('\n') || 'No goals.') + '\n',
  )
}
