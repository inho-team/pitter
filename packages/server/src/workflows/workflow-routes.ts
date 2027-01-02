import { DagAction, WorkflowInput, WorkflowScope, type ApiError } from '@pitter/protocol'
import { ExecutionLocked } from '../shared/http.js'
import type { Context, Hono } from 'hono'
import * as zod from 'zod'
import { body, id, run } from '../teams/teams-routes.js'
import { TeamBadInput } from '../teams/teams.js'
import { WorkflowChanged, type WorkflowsService } from './workflows.js'

/** The runner (Task 3). Manual runs, human decisions, cancel. */
export type WorkflowRunner = {
  dag?: Pick<import('./dag.js').DagScheduler, 'plan' | 'action'>
  start(workflowId: string): void
  decide(runId: string, option: string): void
  cancel(runId: string): void
}

const Ensure = zod
  .object({ scope: WorkflowScope, ownerId: zod.string().min(1), process: WorkflowInput.optional() })
  .strict()
const On = zod.object({ on: zod.boolean() }).strict()
const Decide = zod.object({ option: zod.string().min(1).max(40) }).strict()

/** REST for workflows. All return the full snapshot after the change. Phones (device cookie) use it too. */
export function mountWorkflowRoutes(
  app: Hono,
  workflows: WorkflowsService,
  runner: WorkflowRunner,
  canExecute?: (c: Context) => boolean,
): void {
  const check = (c: Context) => {
    if (canExecute && !canExecute(c)) throw new ExecutionLocked()
  }
  app.get('/api/v1/workflows', (c) => run(c, () => workflows.snapshot()))
  app.post('/api/v1/workflows/ensure', (c) =>
    run(c, async () => {
      const e = await body(c, Ensure)
      return workflows.ensure(e.scope, e.ownerId, e.process)
    }),
  )
  // ?base= is the updatedAt from when editing began. Without it, the later save wins.
  app.put('/api/v1/workflows/:id', async (c) => {
    try {
      const input = await body(c, WorkflowInput)
      const raw = c.req.query('base')
      const base = raw === undefined ? undefined : Number(raw)
      if (base !== undefined && !Number.isSafeInteger(base)) throw new TeamBadInput('base is not a number')
      return c.json(workflows.save(id(c), input, base))
    } catch (e) {
      if (e instanceof WorkflowChanged) return c.json({ code: 'conflict', message: e.message } satisfies ApiError, 409)
      return run(c, () => {
        throw e
      })
    }
  })
  app.post('/api/v1/workflows/:id/on', (c) => run(c, async () => workflows.setOn(id(c), (await body(c, On)).on)))
  app.delete('/api/v1/workflows/:id', (c) => run(c, () => workflows.delete(id(c))))
  app.post('/api/v1/workflows/:id/run', (c) =>
    run(c, () => {
      check(c)
      runner.start(id(c))
      return workflows.snapshot()
    }),
  )
  const brief = zod
    .object({ ticket: zod.string().trim().min(1).max(64).optional(), brief: zod.string().trim().min(1).max(12000) })
    .strict()
  app.post('/api/v1/workflows/:id/dag', (c) =>
    run(c, async () => {
      if (!runner.dag) throw new TeamBadInput('DAG unavailable')
      const input = brief.safeParse(await c.req.json().catch(() => null))
      if (!input.success) throw new TeamBadInput('Enter a workflow request of up to 12,000 characters.')
      check(c)
      runner.dag.plan(id(c), input.data.brief, undefined, undefined, input.data.ticket)
      return workflows.snapshot()
    }),
  )
  app.post('/api/v1/runs/:id/dag', (c) =>
    run(c, async () => {
      if (!runner.dag) throw new TeamBadInput('DAG unavailable')
      const input = DagAction.safeParse(await c.req.json().catch(() => null))
      if (!input.success) throw new TeamBadInput('Check the task list and dependencies before running.')
      // Even stopping one task pumps the remaining graph. Whole-run cancellation stays available.
      check(c)
      runner.dag.action(id(c), input.data)
      return workflows.snapshot()
    }),
  )
  app.post('/api/v1/runs/:id/decide', (c) =>
    run(c, async () => {
      const { option } = await body(c, Decide)
      check(c)
      runner.decide(id(c), option)
      return workflows.snapshot()
    }),
  )
  app.post('/api/v1/runs/:id/cancel', (c) =>
    run(c, () => {
      runner.cancel(id(c))
      return workflows.snapshot()
    }),
  )
}
