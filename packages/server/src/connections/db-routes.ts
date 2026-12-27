import { DbConnectionCreate, DbConnectionUpdate, DbQuery, DbQueryCancel } from '@pitter/protocol'
import type { Context, Hono, MiddlewareHandler } from 'hono'
import type { ConnectionsStore } from './connections-store.js'
import type { SshOpener } from './ssh-opener.js'
import { DbQueries } from './db-queries.js'

export type ConnectionPhone = { unlocked(c: Context): boolean; deviceOf(c: Context): string }

const AT = '/api/v1/db-connections'
const ONE = `${AT}/:id` as const
export function mountDbRoutes(
  app: Hono,
  store: ConnectionsStore,
  opener: SshOpener,
  phone?: ConnectionPhone,
  queries = new DbQueries(store, opener.links),
) {
  const locked = (c: Context) => c.json({ code: 'locked', message: 'The remote admin lock must be opened.' }, 403)
  const admin: MiddlewareHandler = async (c, next) => (!phone || phone.unlocked(c) ? next() : locked(c))
  const reply = async (c: Context, fn: () => Promise<Response>) => {
    try {
      return await fn()
    } catch {
      // Neither input validation nor driver errors may echo credentials or SQL.
      return c.json({ code: 'bad_request', message: 'Check the database connection and SQL statement.' }, 400)
    }
  }
  app.get(AT, (c) => c.json(store.listDatabases()))
  app.post(AT, admin, (c) =>
    reply(c, async () => c.json(await store.saveDatabase(DbConnectionCreate.parse(await c.req.json())))),
  )
  app.patch(ONE, admin, (c) =>
    reply(c, async () =>
      c.json(await store.saveDatabase(DbConnectionUpdate.parse(await c.req.json()), c.req.param('id'))),
    ),
  )
  app.delete(ONE, admin, (c) =>
    reply(c, async () => {
      store.removeDatabase(c.req.param('id'))
      return c.json({ ok: true })
    }),
  )
  const guarded = (c: Context, id: string, fn: (db: ReturnType<ConnectionsStore['database']>) => Promise<Response>) =>
    reply(c, async () => {
      const db = store.database(id)
      if (phone && !phone.unlocked(c) && (db.production || !db.readOnly || (db.via && opener.production(db.via))))
        return locked(c)
      return fn(db)
    })
  app.post(`${ONE}/query`, (c) =>
    guarded(c, c.req.param('id'), async (db) => {
      const q = DbQuery.parse(await c.req.json())
      return c.json(await queries.run(db, q, c.req.raw.signal))
    }),
  )
  app.post(`${ONE}/cancel`, (c) =>
    guarded(c, c.req.param('id'), async (db) => {
      queries.cancel(DbQueryCancel.parse(await c.req.json()).id, db.id)
      return c.json({ ok: true })
    }),
  )
}
