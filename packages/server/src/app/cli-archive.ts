import type { Hono } from 'hono'
import * as z from 'zod'
import { importChats, listImportedArchives, listImportedChats, readImportedChat } from '../storage/import-chats.js'
import type { Store } from '../storage/store.js'
import type { HostsService } from '../hosts/hosts-service.js'

const id = z.string().min(1).max(4096)
const source = z.strictObject({ hostId: id, sessionId: id })
const link = source.extend({
  worktreeId: id,
  agent: z.enum(['claude', 'codex', 'antigravity']),
  text: z.string().trim().min(1).max(32000),
  requestId: z.uuid(),
})
const reference = (host: string, session: string) => 'archive.links.' + JSON.stringify([host, session])

/** Only the authenticated local CLI mounts this router. Archive paths never select an execution folder. */
export function mountArchive(app: Hono, store: Store, hosts: HostsService) {
  app.use('/archive/*', async (c, next) => {
    c.header('Cache-Control', 'no-store')
    if (c.req.header('origin') !== undefined) return c.body(null, 403)
    await next()
  })
  app.post('/archive/import', async (c) => {
    const body = c.req.raw.body
    if (body && c.req.header('content-type') === 'application/x-ndjson') {
      try {
        return c.json(await importChats(store, body))
      } catch {
        // The response below covers every failed import.
      }
    }
    return c.json(
      { code: 'bad_request', message: 'Check the original file and try again. Existing chats are unchanged.' },
      400,
    )
  })
  app.get('/archive/list', (c) =>
    c.json({
      chats: listImportedChats(store),
      archives: listImportedArchives(store).map(({ report, gaps, projects, local }) => ({
        report,
        gaps,
        projects,
        local,
      })),
    }),
  )
  app.post('/archive/read', async (c) => {
    const q = source.safeParse(await c.req.json().catch(() => null))
    if (q.success) {
      const { hostId, sessionId } = q.data
      const chat = readImportedChat(store, hostId, sessionId)
      if (chat) return c.json({ ...chat, linked: store.getSetting<string[]>(reference(hostId, sessionId), []) })
    }
    return c.json({ code: 'bad_request', message: 'Select a conversation from your archive.' }, 400)
  })
  app.post('/archive/link', async (c) => {
    const q = link.safeParse(await c.req.json().catch(() => null))
    if (q.success && hosts.localSessions) {
      const { hostId, sessionId, worktreeId, agent, text, requestId } = q.data
      const local = hosts.summaries().find((h) => hosts.localProjects(h.id))
      if (local && readImportedChat(store, hostId, sessionId)) {
        try {
          hosts.router?.check(local.id, '', agent)
          const key = reference(hostId, sessionId)
          const chatId = await hosts.localSessions.create({
            v: 1,
            type: 'agent.create',
            hostId: local.id,
            worktreeId,
            agent,
            text,
            reqId: 'archive:' + requestId,
          })
          store.setSetting(key, [...new Set([...store.getSetting<string[]>(key, []), chatId])])
          return c.json({ hostId: local.id, sessionId: chatId })
        } catch {
          // The response below covers every failed start.
        }
      }
    }
    return c.json(
      {
        code: 'bad_request',
        message: 'Check your chats before trying again. Choose an open project on this computer.',
      },
      400,
    )
  })
}
