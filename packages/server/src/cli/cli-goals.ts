import { EvidenceInput, GoalProgress, GoalStart } from '@pitter/protocol'
import type { Hono } from 'hono'
import * as z from 'zod'
import type { CliCaller } from '../callers/cli-caller.js'
import type { CliLookup } from '../callers/cli-lookup.js'
import type { TeamsService } from '../teams/teams.js'
import { GoalError } from '../goals/goals.js'

export function mountGoals(cli: Hono<{ Variables: { caller: CliCaller } }>, teams: TeamsService, lookup: CliLookup) {
  const step = z.coerce.number().int().positive()
  for (const path of ['/goals', '/goals/*'])
    cli.use(path, async (c, next) => {
      if (!c.get('caller').local || c.get('caller').external)
        return c.json({ code: 'forbidden', message: 'Goals require local CLI access.' }, 403)
      await next()
    })
  const respond = async <T>(work: () => T | Promise<T>) => {
    try {
      return Response.json(await work())
    } catch (e) {
      if (e instanceof GoalError || e instanceof z.ZodError || e instanceof SyntaxError)
        return Response.json(
          { code: 'bad_request', message: e instanceof GoalError ? e.message : 'Check the goal fields.' },
          { status: 400 },
        )
      throw e
    }
  }
  cli.get('/goals', (c) => c.json(teams.goals.list()))
  cli.get('/goals/:id', (c) => respond(() => teams.goals.show(c.req.param('id'))))
  cli.get('/goals/:id/resume', (c) => respond(() => ({ markdown: teams.goals.resume(c.req.param('id')) })))
  cli.post('/goals', (c) =>
    respond(async () => {
      const input = GoalStart.parse(await c.req.json())
      const id = 'assistant' in input.owner ? 'assistant' : input.owner.memberId
      const member = teams.snapshot().members.find((m) => m.id === id)
      if (!member) throw new GoalError('Unknown goal owner.')
      const tree = input.worktreeId ? await lookup.worktree(input.worktreeId) : undefined
      if (tree && tree.hostId !== c.get('caller').hostId) throw new GoalError('Choose a local worktree.')
      return teams.goals.start(
        input,
        tree ? { hostId: tree.hostId, worktreeId: tree.id } : undefined,
        teams.profiles.resolve(member).hash,
      )
    }),
  )
  cli.post('/goals/:id/steps/:n', (c) =>
    respond(async () =>
      teams.goals.step(c.req.param('id'), step.parse(c.req.param('n')), GoalProgress.parse(await c.req.json())),
    ),
  )
  cli.post('/goals/:id/steps/:n/evidence', (c) =>
    respond(async () =>
      teams.goals.evidence(c.req.param('id'), step.parse(c.req.param('n')), EvidenceInput.parse(await c.req.json())),
    ),
  )
  cli.post('/goals/:id/verify', (c) =>
    respond(async () => {
      const id = c.req.param('id')
      const target = teams.goals.show(id).worktree
      const tree =
        target && target.hostId === c.get('caller').hostId
          ? await lookup.worktree(target.worktreeId, target.hostId)
          : undefined
      return teams.goals.verify(id, tree?.hostId === target?.hostId ? tree?.path : undefined)
    }),
  )
}
