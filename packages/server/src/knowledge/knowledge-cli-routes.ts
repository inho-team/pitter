import { KnowledgeSearch } from '@pitter/protocol'
import { Hono } from 'hono'
import * as z from 'zod'
import { KnowledgeError } from './errors.js'
import { knowledgeReply } from './knowledge-routes.js'
import type { KnowledgeService } from './knowledge.js'
import { queryReferences } from './references.js'

const topic = z.string().normalize('NFC').trim().min(1)
const position = z
  .string()
  .regex(/^\d{1,9}$/)
  .transform(Number)
const search = z.strictObject({
  q: KnowledgeSearch.shape.text,
  topic: topic.optional(),
  limit: z
    .string()
    .regex(/^(?:[1-9]|1\d|20)$/)
    .transform(Number)
    .optional(),
})
const range = z.strictObject({ topic, source: z.string().min(1), start: position.optional(), end: position.optional() })

async function topicId(knowledge: KnowledgeService, value: string) {
  const { topics } = await knowledge.snapshot()
  const match = topics.find((t) => t.id === value) ?? topics.find((t) => t.name === value)
  if (!match) throw new KnowledgeError('not_found', 'Topic not found.')
  return match.id
}

/** Both listeners authenticate the CLI caller before mounting these read-only routes. */
export function knowledgeCliRoutes(knowledge?: KnowledgeService): Hono {
  const cli = new Hono()
  for (const action of ['list', 'search', 'get'] as const) {
    cli.get('/refs/' + action, async (c) => {
      try {
        return c.json(await queryReferences(action, new URL(c.req.url).searchParams))
      } catch (e) {
        if (e instanceof Error && !('code' in e) && !(e instanceof SyntaxError))
          return c.json({ code: 'bad_request', message: e.message }, 400)
        return c.json({ code: 'internal', message: 'Could not read references.' }, 500)
      }
    })
  }
  if (!knowledge) return cli
  const reply = knowledgeReply(knowledge)
  cli.get('/list', (c) =>
    reply(c, async () => {
      const { dir: _dir, ...snapshot } = await knowledge.snapshot()
      return snapshot
    }),
  )
  cli.get('/sources', (c) =>
    reply(c, async () => {
      const q = topic.safeParse(c.req.query('topic'))
      if (!q.success) throw new KnowledgeError('bad_request', 'Specify a topic name or ID.')
      return { sources: await knowledge.sources(await topicId(knowledge, q.data)) }
    }),
  )
  cli.get('/search', (c) =>
    reply(c, async () => {
      const q = search.safeParse(c.req.query())
      if (!q.success)
        throw new KnowledgeError('bad_request', 'Specify a search term (1–200 characters) and a limit from 1 to 20.')
      const { q: text, topic, limit = 5 } = q.data
      const hits = await knowledge.search({ text, ...(topic ? { topicId: await topicId(knowledge, topic) } : {}) })
      return { hits: hits.slice(0, limit), more: hits.length > limit }
    }),
  )
  cli.get('/text', (c) =>
    reply(c, async () => {
      const q = range.safeParse(c.req.query())
      if (!q.success || (q.data.end !== undefined && q.data.end < (q.data.start ?? 0)))
        throw new KnowledgeError('bad_request', 'Specify a topic, source ID and valid text positions.')
      const { topic, source, start = 0, end } = q.data
      return knowledge.text(await topicId(knowledge, topic), source, start, end)
    }),
  )
  return cli
}
