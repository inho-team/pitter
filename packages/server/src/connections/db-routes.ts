import { DbConnectionCreate, DbConnectionUpdate, DbObjectKind, DbQuery, DbQueryCancel } from '@pitter/protocol'
import type { Context, Hono, MiddlewareHandler } from 'hono'
import * as z from 'zod'
import type { ConnectionsStore } from './connections-store.js'
import type { SshOpener } from './ssh-opener.js'
import { objectDetail, objectPage, schemaPage } from './db-catalog.js'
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
const integer = z.string().regex(/^\d+$/).transform(Number).pipe(z.int().nonnegative())
const flag = z
  .enum(['true', 'false'])
  .transform((value) => value === 'true')
  .default(false)
const identifier = z
  .string()
  .min(1)
  .max(512)
  .refine((value) => !value.includes('\0'))
const revision = integer.optional()
const PageOptions = z.object({
  system: flag,
  offset: integer.pipe(z.number().max(2147483647)).default(0),
  revision,
})
const SearchOptions = PageOptions.extend({
  q: z
    .string()
    .max(200)
    .refine((value) => !value.includes('\0'))
    .default(''),
  schema: identifier.optional(),
  types: z
    .string()
    .max(64)
    .transform((value) => value.split(','))
    .pipe(DbObjectKind.array())
    .optional(),
  limit: integer.pipe(z.number().positive()).default(100),
  comments: flag,
})
const DetailOptions = z.object({
  schema: identifier,
  name: identifier,
  kind: DbObjectKind,
  oid: z
    .string()
    .regex(/^[1-9]\d{0,9}$/)
    .refine((value) => Number(value) <= 4294967295)
    .optional(),
  revision,
})

export function mountDbRoutes(
  app: Hono,
  store: ConnectionsStore,
  opener: SshOpener,
  phone?: ConnectionPhone,
  queries = new DbQueries(store, opener.links),
) {
  const locked = (c: Context) => c.json({ code: 'locked', message: 'The remote admin lock must be opened.' }, 403)
  const admin: MiddlewareHandler = async (c, next) => (!phone || phone.unlocked(c) ? next() : locked(c))
  const reply = async (
    c: Context,
    fn: () => Promise<Response>,
    message = 'Check the database connection and SQL statement.',
  ) => {
    try {
      return await fn()
    } catch (error) {
      // Neither input validation nor driver errors may echo credentials or SQL.
      return c.json({ code: dbErrorCode(error), message }, 400)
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
  type WithDatabase = (db: ReturnType<ConnectionsStore['database']>) => Promise<Response>
  const guarded = (c: Context, id: string, fn: WithDatabase, message?: string) =>
    reply(
      c,
      async () => {
        const db = store.database(id)
        if (phone && !phone.unlocked(c) && (db.production || !db.readOnly || (db.via && opener.production(db.via))))
          return locked(c)
        return fn(db)
      },
      message,
    )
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

  const metadata = (c: Context, id: string, fn: WithDatabase) => {
    c.header('Cache-Control', 'no-store')
    return guarded(c, id, fn, 'Could not load database objects. Check the connection and try again.')
  }
  const detail = async (c: Context, db: ReturnType<ConnectionsStore['database']>, input: object) => {
    const options = DetailOptions.parse(input)
    const result = await queries.catalog(db, options.revision ?? db.revision, c.req.raw.signal, (client) =>
      objectDetail(client, options.schema, options.name, options.kind, options.oid),
    )
    if (!result)
      return c.json(
        { code: 'not_found', message: 'This database object is unavailable. Refresh the list and try again.' },
        404,
      )
    return c.json(result)
  }
  app.get(`${ONE}/schemas`, (c) =>
    metadata(c, c.req.param('id'), async (db) => {
      const options = PageOptions.parse(c.req.query())
      const page = await queries.catalog(db, options.revision ?? db.revision, c.req.raw.signal, (client) =>
        schemaPage(client, options.system, options.offset),
      )
      return c.json(page)
    }),
  )
  app.get(`${ONE}/objects`, (c) =>
    metadata(c, c.req.param('id'), async (db) => {
      const query = c.req.query()
      // Query parameters also address literal dot names, which a browser normalizes in URL paths.
      if (query.name !== undefined) return detail(c, db, query)
      const options = SearchOptions.parse(query)
      const page = await queries.catalog(db, options.revision ?? db.revision, c.req.raw.signal, (client) =>
        objectPage(client, options),
      )
      return c.json(page)
    }),
  )
  app.get(`${ONE}/objects/:schema/:name`, (c) =>
    metadata(c, c.req.param('id'), (db) => detail(c, db, { ...c.req.query(), ...c.req.param() })),
  )
}
