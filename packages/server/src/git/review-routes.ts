import {
  CreateReview,
  NoteInput,
  NotePatch,
  ReviewCheckRequest,
  ReviewChecksRequest,
  SendToAgent,
  type ApiError,
  type SentToAgent,
} from '@pitter/protocol'
import type { Context, Hono } from 'hono'
import type * as z from 'zod'
import { randomUUID } from 'node:crypto'
import type { AgentRelay } from '../agents/agent-relay.js'
import type { HostsService } from '../hosts/hosts-service.js'
import { toApiError } from '../shared/http.js'
import { NoteNotFound, TooManyNotes, type NotesService } from './notes.js'
import { ReviewService } from './reviews.js'

class BadRequest extends Error {}

export type ReviewDeps = {
  prWatch?: import('../git/pr-watch.js').PrWatchService
  hosts: HostsService
  notes: NotesService
  agents: AgentRelay
}

/** REST for reviews: line notes and sending to an agent. Shared by the Mac window and phones. */
export function mountReviewRoutes(
  app: Hono,
  {
    hosts,
    notes,
    prWatch,
  }: Pick<ReviewDeps, 'notes' | 'prWatch'> & {
    hosts: Pick<HostsService, 'gitFor' | 'localProjects' | 'summaries'> & {
      localSessions?: Pick<import('../hosts/local-session-port.js').LocalSessionPort, 'create' | 'send' | 'list'>
    }
  },
): void {
  const run = async (c: Context, fn: () => unknown) => {
    try {
      return c.json((await fn()) as object)
    } catch (e) {
      const refuse = (status: 400 | 404, code: ApiError['code']) =>
        c.json({ code, message: (e as Error).message } satisfies ApiError, status)
      if (e instanceof BadRequest) return refuse(400, 'bad_request')
      if (e instanceof TooManyNotes) return refuse(400, 'limit_reached')
      if (e instanceof NoteNotFound) return refuse(404, 'not_found')
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  }
  const body = async <T>(c: Context, schema: z.ZodType<T>): Promise<T> => {
    const r = schema.safeParse(await c.req.json().catch(() => null))
    if (!r.success) throw new BadRequest(r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; '))
    return r.data
  }
  const reviews = new ReviewService(hosts)
  const HOST = '/api/v1/hosts/:id'
  const need = (c: Context, key: string): string => {
    const v = c.req.query(key)
    if (!v) throw new BadRequest(`${key} is required.`)
    return v
  }
  app.get(`${HOST}/review`, (c) =>
    run(c, async () => {
      const host = c.req.param('id')
      const wt = need(c, 'worktree')
      const status = await reviews.status(host, wt)
      prWatch?.found(host, wt, status)
      return status
    }),
  )
  app.get(`${HOST}/review/draft`, (c) =>
    run(c, () => reviews.draft(c.req.param('id'), need(c, 'worktree'), need(c, 'base'))),
  )
  app.post(`${HOST}/review`, (c) =>
    run(c, async () => {
      const input = await body(c, CreateReview)
      const result = await reviews.create(c.req.param('id'), input)
      prWatch?.refresh(c.req.param('id'), input.worktree)
      return result
    }),
  )
  app.post(`${HOST}/review/checks`, (c) =>
    run(c, async () => ({
      checks: await reviews.checks(c.req.param('id'), await body(c, ReviewChecksRequest)),
    })),
  )
  app.post(`${HOST}/review/check`, (c) =>
    run(c, async () => ({ details: await reviews.check(c.req.param('id'), await body(c, ReviewCheckRequest)) })),
  )
  app.post(`${HOST}/review/rerun`, (c) =>
    run(c, async () => {
      const input = await body(c, ReviewChecksRequest)
      const result = await reviews.rerun(c.req.param('id'), input)
      prWatch?.refresh(c.req.param('id'), input.worktree)
      return result
    }),
  )
  app.post('/api/v1/notes', (c) =>
    run(c, async () => {
      const input = await body(c, NoteInput)
      if (!hosts.summaries().some((h) => h.id === input.hostId)) throw new BadRequest('Unknown device.')
      return notes.create(input)
    }),
  )
  app.patch('/api/v1/notes/:id', (c) =>
    run(c, async () => notes.edit(c.req.param('id'), (await body(c, NotePatch)).text)),
  )
  app.delete('/api/v1/notes/:id', (c) => run(c, () => notes.delete(c.req.param('id'))))

  app.post('/api/v1/hosts/:id/agent-message', (c) =>
    run(c, async (): Promise<SentToAgent> => {
      const a = await body(c, SendToAgent)
      const hostId = c.req.param('id')
      const sessions = hosts.localSessions
      if (!sessions || !hosts.localProjects(hostId))
        throw new BadRequest('Open the project on this computer and try again.')
      const message = { v: 1 as const, hostId, reqId: randomUUID(), text: a.text }
      let sessionId: string
      if ('sessionId' in a.to) {
        sessionId = a.to.sessionId
        if (sessions.list(hostId).find((s) => s.sessionId === sessionId)?.worktreeId !== a.worktree)
          throw new BadRequest('Select a conversation for this project.')
        await sessions.send({ ...message, type: 'agent.send', sessionId })
      } else {
        sessionId = await sessions.create({
          ...message,
          type: 'agent.create',
          agent: a.to.agent,
          worktreeId: a.worktree,
        })
      }
      notes.markSent(a.notes)
      return { sessionId }
    }),
  )
}
