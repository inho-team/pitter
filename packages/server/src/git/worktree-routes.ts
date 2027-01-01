import {
  TidyResource,
  PinWorktree,
  WorktreeMove,
  CreateWorktree,
  RemoveWorktree,
  type ApiError,
  type RemovalChanged,
} from '@pitter/protocol'
import { MissingCreation } from '../projects/local-projects.js'
import type { Context, Hono } from 'hono'
import { toApiError } from '../shared/http.js'
import { WorktreeChanged, WorktreeRefused, type WorktreeService } from './worktree-service.js'

const BASE = '/api/v1/hosts/:id/worktrees'

/**
 * REST for worktrees. Shared by the Mac window and phones.
 * unlocked: whether the remote admin lock was opened. Asked on the external port when deleting a worktree that has something to lose.
 */
export function mountWorktreeRoutes(
  app: Hono,
  worktrees: WorktreeService,
  unlocked?: (c: Context) => boolean,
  canExecute?: (c: Context) => boolean,
): void {
  const refuse = (c: Context, status: 400 | 403 | 404 | 409, code: ApiError['code'], message: string) =>
    c.json({ code, message } satisfies ApiError, status)
  const failed = (c: Context, e: unknown) => {
    if (e instanceof WorktreeChanged)
      return c.json({ code: 'conflict', message: e.message, check: e.check } satisfies RemovalChanged, 409)
    if (e instanceof WorktreeRefused) return refuse(c, e.code === 'not_found' ? 404 : 400, e.code, e.message)
    const { status, body } = toApiError(e)
    return c.json(body, status)
  }

  app.get(`${BASE}/resources`, async (c) => {
    try {
      return c.json(await worktrees.resources.list(c.req.param('id')))
    } catch (e) {
      return failed(c, e)
    }
  })
  app.post(`${BASE}/resources`, async (c) => {
    if (unlocked && !unlocked(c)) return refuse(c, 403, 'locked', 'Open the admin lock.')
    const q = TidyResource.safeParse(await c.req.json().catch(() => null))
    if (!q.success) return refuse(c, 400, 'bad_request', 'The delete request is not in the right format.')
    try {
      return c.json({ removed: await worktrees.resources.remove(c.req.param('id'), q.data) })
    } catch (e) {
      return failed(c, e)
    }
  })
  app.get(`${BASE}/refs`, async (c) => {
    const repo = c.req.query('repo')
    if (!repo) return refuse(c, 400, 'bad_request', 'repo is required.')
    try {
      return c.json(await worktrees.refs(c.req.param('id'), repo, c.req.query('query') ?? ''))
    } catch (e) {
      return failed(c, e)
    }
  })
  app.post(BASE, async (c) => {
    if (unlocked && worktrees.isLocalProject?.(c.req.param('id')))
      return refuse(c, 403, 'forbidden', 'Create the branch on the computer that holds the project.')
    if (canExecute && !canExecute(c)) return refuse(c, 403, 'locked', 'Unlock admin access and try again.')
    const body = CreateWorktree.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return refuse(c, 400, 'bad_request', 'A name and a base branch are required.')
    if (body.data.setup && body.data.setup !== 'skip' && unlocked && !unlocked(c))
      return refuse(c, 403, 'locked', 'Open the admin lock.')
    try {
      return c.json(await worktrees.create(c.req.param('id'), body.data), 201)
    } catch (e) {
      if (body.data.replay && e instanceof MissingCreation) return refuse(c, 409, 'request_gone', e.message)
      return failed(c, e)
    }
  })
  app.post(`${BASE}/status`, async (c) => {
    const input = WorktreeMove.safeParse(await c.req.json().catch(() => null))
    if (!input.success) return refuse(c, 400, 'bad_request', 'Invalid worktree status.')
    try {
      return c.json(await worktrees.move(c.req.param('id'), input.data))
    } catch (e) {
      return failed(c, e)
    }
  })
  app.post(`${BASE}/pin`, async (c) => {
    if (unlocked && !unlocked(c)) return refuse(c, 403, 'locked', 'Open the admin lock.')
    const body = PinWorktree.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return refuse(c, 400, 'bad_request', 'The worktree and whether to pin it are required.')
    try {
      return c.json(await worktrees.pin(c.req.param('id'), body.data.worktree, body.data.pinned))
    } catch (e) {
      return failed(c, e)
    }
  })
  app.get(`${BASE}/merged`, async (c) => {
    try {
      return c.json(await worktrees.merged(c.req.param('id')))
    } catch (e) {
      return failed(c, e)
    }
  })
  app.get(`${BASE}/removal`, async (c) => {
    const worktree = c.req.query('worktree')
    if (!worktree) return refuse(c, 400, 'bad_request', 'worktree is required.')
    try {
      return c.json(await worktrees.checkRemoval(c.req.param('id'), worktree))
    } catch (e) {
      return failed(c, e)
    }
  })
  app.post(`${BASE}/remove`, async (c) => {
    if (unlocked && worktrees.isLocalProject?.(c.req.param('id')))
      return refuse(c, 403, 'forbidden', 'Remove the folder on the computer that holds the project.')
    if (canExecute && !canExecute(c)) return refuse(c, 403, 'locked', 'Unlock admin access and try again.')
    const body = RemoveWorktree.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return refuse(c, 400, 'bad_request', 'The delete request is not in the right format.')
    if (body.data.force && unlocked && !unlocked(c))
      return refuse(c, 403, 'locked', 'The remote admin lock must be opened.')
    try {
      return c.json(await worktrees.remove(c.req.param('id'), body.data))
    } catch (e) {
      return failed(c, e)
    }
  })
}
