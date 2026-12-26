import type { Hono } from 'hono'
import * as z from 'zod'
import type { CliTasks } from './cli-tasks.js'
import type { TaskStore } from './task-store.js'
import { toApiError } from '../shared/http.js'

const Action = z.strictObject({
  id: z.string(),
  version: z.number(),
  action: z.enum(['stop', 'close', 'decide']),
  answer: z.string().optional(),
})
export function mountTaskBoard(app: Hono, tasks: CliTasks, saved: TaskStore) {
  const path = '/api/v1/task-board'
  app.get(path, (c) =>
    c.json(
      saved
        .all()
        .filter((t) => !t.external)
        .map((t) => tasks.show(t.id)),
    ),
  )
  app.post(path, async (c) => {
    const q = Action.safeParse(await c.req.json().catch(() => null))
    const row = q.success && saved.get(q.data.id)
    if (!q.success || !row || row.external || row.updatedAt !== q.data.version)
      return c.json({ code: 'conflict', message: 'Task changed. Refresh and try again.' }, 409)
    const caller = { hostId: row.owner.hostId, local: true, everywhere: true }
    const { id, action, answer } = q.data
    try {
      if (action === 'decide') return c.json(await tasks.decide(id, answer ?? '', undefined, caller))
      if (action === 'stop') return c.json(await tasks.stop(id, {}, caller))
      return c.json(await tasks.close(id, {}, caller))
    } catch (e) {
      const { body, status } = toApiError(e)
      return c.json(body, status)
    }
  })
}
