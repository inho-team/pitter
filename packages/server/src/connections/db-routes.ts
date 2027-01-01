import { DbConnectionCreate, DbConnectionUpdate, DbQuery, DbQueryCancel } from '@pitter/protocol'
import type { Context, Hono, MiddlewareHandler } from 'hono'
import type { ConnectionsStore } from './connections-store.js'
import type { SshOpener } from './ssh-opener.js'
import { DbQueries, QueryRejected } from './db-queries.js'

export type ConnectionPhone = { unlocked(c: Context): boolean; deviceOf(c: Context): string }

const errorCodes = new Map([
  ['28P01', 'auth_failed'],
  ['28000', 'auth_failed'],
  ['ETIMEDOUT', 'timeout'],
  ['57014', 'timeout'],
  ['42601', 'syntax_error'],
  ['25006', 'read_only_violation'],
  ['ECONNREFUSED', 'connection_refused'],
  ['CERT_HAS_EXPIRED', 'tls_error'],
  ['CERT_NOT_YET_VALID', 'tls_error'],
  ['DEPTH_ZERO_SELF_SIGNED_CERT', 'tls_error'],
  ['SELF_SIGNED_CERT_IN_CHAIN', 'tls_error'],
  ['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'tls_error'],
  ['UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'tls_error'],
])

// Only allowlisted categories cross the HTTP boundary. Never pass through
// driver messages, even after redaction, since they can include a whole query.
export function dbErrorCode(error: unknown) {
  if (error instanceof QueryRejected) return error.code
  if (!error || typeof error !== 'object') return 'bad_request'
  const code = 'code' in error ? error.code : undefined
  if (typeof code === 'string') {
    if (/^(ERR_TLS_|ERR_SSL_)/.test(code)) return 'tls_error'
    const category = errorCodes.get(code)
    if (category) return category
  }
  if (error instanceof Error) {
    if (
      error.name === 'TimeoutError' ||
      error.message === 'timeout expired' ||
      error.message === 'Connection terminated due to connection timeout'
    )
      return 'timeout'
    if (error.message === 'The server does not support SSL connections') return 'tls_error'
  }
  return 'bad_request'
}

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
    } catch (error) {
      return c.json({ code: dbErrorCode(error), message: 'Check the database connection and SQL statement.' }, 400)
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
