import { Delegation } from '@pitter/protocol'
import type { Hono } from 'hono'
import * as z from 'zod'
import type { TaskStore } from './task-store.js'

const Change = z.strictObject({ setting: Delegation.nullable() })

/** Only mounted on the UI admin listener. Never expose this capability to CLI or MCP. */
export function mountDelegation(app: Hono, saved: TaskStore, isChat: (host: string, session: string) => boolean) {
  app.on(['GET', 'PATCH'], '/api/v1/task-board/delegation', async (c) => {
    c.header('Cache-Control', 'no-store')
    const hostId = c.req.query('hostId')
    const sessionId = c.req.query('sessionId')
    const change = c.req.method === 'PATCH' ? Change.safeParse(await c.req.json().catch(() => null)) : undefined
    if (change && !change.success) return c.json({ code: 'bad_request', message: 'Invalid delegation limits.' }, 400)
    if (
      !hostId ||
      !sessionId ||
      !isChat(hostId, sessionId) ||
      saved.all().some((t) => t.hostId === hostId && t.sessionId === sessionId)
    )
      return c.json({ code: 'forbidden', message: 'Select an open owner chat.' }, 403)
    const owner = { hostId, sessionId, chat: true }
    if (change) saved.setDelegation(hostId, sessionId, change.data.setting)
    return c.json({ setting: saved.savedDelegation(owner) ?? null, open: saved.open(owner).length })
  })
}

export function removeDelegation(saved: TaskStore) {
  return (host: string, ids: string[]) => {
    for (const id of ids) saved.forgetDelegation(host, id)
  }
}
