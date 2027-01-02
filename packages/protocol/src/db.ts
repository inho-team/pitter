import * as z from 'zod'
import { SqlRisk } from './sql-risk.js'
export { classifySqlRisk, SqlRisk } from './sql-risk.js'
import { Connection, ConnectionSecrets } from './connection.js'
export * from './db-catalog.js'

export const DbConnectionSecrets = ConnectionSecrets
export type DbConnectionSecrets = z.infer<typeof DbConnectionSecrets>
const fields = Connection.pick({
  name: true,
  group: true,
  color: true,
  production: true,
  user: true,
  via: true,
}).extend({
  kind: z.literal('db'),
  engine: z.literal('postgres'),
  host: z
    .string()
    .min(1)
    .max(253)
    .regex(/^[a-zA-Z0-9.:%_-]+$/),
  port: Connection.shape.port,
  database: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .regex(/^[^\p{Cc}]+$/u),
  ssl: z.enum(['verify', 'disable']),
  readOnly: z.boolean(),
  certificate: z
    .string()
    .regex(/^-----BEGIN CERTIFICATE-----[a-zA-Z0-9+/=\s]+-----END CERTIFICATE-----\s*$/)
    .max(32768)
    .optional(),
})
const safe = (v: z.infer<typeof fields>) => !v.production || v.readOnly
export const DbConnection = fields
  .extend({
    ...Connection.pick({ id: true, createdAt: true, saved: true }).shape,
    revision: z.int().nonnegative().default(0),
  })
  .strict()
  .refine(safe)
export type DbConnection = z.infer<typeof DbConnection>
export const DbConnectionCreate = fields
  .extend({
    port: fields.shape.port.default(5432),
    ssl: fields.shape.ssl.default('verify'),
    readOnly: z.boolean().default(true),
    production: z.boolean().default(false),
    secrets: DbConnectionSecrets.optional(),
  })
  .strict()
  .refine(safe)
export type DbConnectionCreate = z.infer<typeof DbConnectionCreate>
/** Replace public fields. Omit a secret to keep it or send null to erase it. */
export const DbConnectionUpdate = fields
  .extend({
    secrets: z
      .strictObject({
        password: ConnectionSecrets.shape.password.nullable(),
        privateKey: ConnectionSecrets.shape.privateKey.nullable(),
        passphrase: ConnectionSecrets.shape.passphrase.nullable(),
      })
      .optional(),
  })
  .strict()
  .refine(safe)
export type DbConnectionUpdate = z.infer<typeof DbConnectionUpdate>
export const DbQueryCancel = z.strictObject({ id: z.uuid() })
export type DbQueryCancel = z.infer<typeof DbQueryCancel>
export const DbQuery = DbQueryCancel.extend({
  sql: z
    .string()
    .trim()
    .min(1)
    .max(65536)
    .refine((s) => !s.includes('\0')),
  revision: z.int().nonnegative(),
  confirmed: z.boolean().default(false),
})
export type DbQuery = z.infer<typeof DbQuery>
export const DbResult = z.strictObject({
  risk: SqlRisk.optional(),
  columns: z.array(z.string()),
  rows: z.array(z.array(z.string().nullable())).max(200),
  truncated: z.int().nonnegative(),
  elapsedMs: z.int().nonnegative(),
  affected: z.int().nonnegative(),
})
export type DbResult = z.infer<typeof DbResult>
