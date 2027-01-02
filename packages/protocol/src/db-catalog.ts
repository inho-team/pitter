import * as z from 'zod'

export const DbObjectKind = z.enum(['table', 'view', 'materialized', 'function'])
export type DbObjectKind = z.infer<typeof DbObjectKind>
const identifier = z
  .string()
  .min(1)
  .max(256)
  .refine((s) => !s.includes('\0'))

export const DbSchemaPage = z.strictObject({ schemas: z.array(identifier).max(100), more: z.boolean() })
export type DbSchemaPage = z.infer<typeof DbSchemaPage>
export const DbObject = z.strictObject({
  schema: identifier,
  name: identifier,
  kind: DbObjectKind,
  oid: z.string().regex(/^[1-9]\d{0,9}$/),
  comment: z.string().nullable(),
  arguments: z.string().nullable(),
})
export type DbObject = z.infer<typeof DbObject>
export const DbObjectPage = z.strictObject({ objects: z.array(DbObject).max(100), more: z.boolean() })
export type DbObjectPage = z.infer<typeof DbObjectPage>

export const DbColumn = z.strictObject({
  name: identifier,
  type: z.string(),
  nullable: z.boolean(),
  defaultValue: z.string().nullable(),
  comment: z.string().nullable(),
  primary: z.boolean(),
})
export type DbColumn = z.infer<typeof DbColumn>
export const DbForeignKey = z
  .strictObject({
    name: identifier,
    columns: z.array(identifier).min(1),
    schema: identifier,
    table: identifier,
    references: z.array(identifier).min(1),
  })
  .refine((key) => key.columns.length === key.references.length)
export type DbForeignKey = z.infer<typeof DbForeignKey>
export const DbIndex = z.strictObject({ name: identifier, definition: z.string() })
export type DbIndex = z.infer<typeof DbIndex>
export const DbObjectDetail = z.strictObject({
  object: DbObject,
  columns: z.array(DbColumn),
  foreignKeys: z.array(DbForeignKey),
  indexes: z.array(DbIndex),
  estimatedRows: z.number().nullable(),
  ddl: z.string(),
})
export type DbObjectDetail = z.infer<typeof DbObjectDetail>
