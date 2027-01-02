import { DbObject, DbObjectDetail, DbObjectPage, DbSchemaPage, type DbObjectKind } from '@pitter/protocol'
import type { Client } from 'pg'

const PAGE_SIZE = 100
const SCHEMAS = `
  SELECT n.oid, n.nspname::text AS name
  FROM pg_catalog.pg_namespace AS n
  WHERE pg_catalog.has_schema_privilege(n.oid, 'USAGE')
    AND NOT pg_catalog.pg_is_other_temp_schema(n.oid)
`

const SCHEMA_PAGE = `
  SELECT COALESCE(jsonb_agg(name ORDER BY name COLLATE "C"), '[]')::text AS value
  FROM (
    SELECT name FROM (${SCHEMAS}) AS ns
    WHERE ($1::boolean OR (left(name, 3) <> 'pg_' AND name <> 'information_schema'))
    ORDER BY name COLLATE "C"
    LIMIT $2::integer OFFSET $3::integer
  ) AS page
`

const COLUMN_PRIVILEGES = 'SELECT, INSERT, UPDATE, REFERENCES'
const OBJECTS = `
  WITH namespaces AS (${SCHEMAS}), objects AS (
    SELECT ns.name AS schema, r.relname::text AS name, r.oid, r.reltuples AS estimated_rows,
      CASE r.relkind WHEN 'v' THEN 'view' WHEN 'm' THEN 'materialized' ELSE 'table' END AS kind,
      pg_catalog.obj_description(r.oid, 'pg_class') AS comment
    FROM pg_catalog.pg_class AS r
    JOIN namespaces AS ns ON ns.oid = r.relnamespace
    WHERE r.relkind IN ('r', 'p', 'f', 'v', 'm')
      AND (pg_catalog.has_table_privilege(r.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
        OR pg_catalog.has_any_column_privilege(r.oid, '${COLUMN_PRIVILEGES}'))
    UNION ALL
    SELECT ns.name, p.proname::text, p.oid, NULL, 'function', pg_catalog.obj_description(p.oid, 'pg_proc')
    FROM pg_catalog.pg_proc AS p
    JOIN namespaces AS ns ON ns.oid = p.pronamespace
    WHERE p.prokind IN ('f', 'w', 'a') AND pg_catalog.has_function_privilege(p.oid, 'EXECUTE')
  )
`

const OBJECT = `jsonb_build_object(
  'schema', o.schema, 'name', o.name, 'kind', o.kind, 'oid', o.oid::text, 'comment', o.comment,
  'arguments', CASE WHEN o.kind = 'function' THEN pg_catalog.pg_get_function_identity_arguments(o.oid) END
)`

const OBJECT_ORDER = `o.schema COLLATE "C", o.name COLLATE "C", o.kind COLLATE "C", o.oid`
const OBJECT_PAGE = `${OBJECTS}
  SELECT COALESCE(jsonb_agg(${OBJECT} ORDER BY ${OBJECT_ORDER}), '[]')::text AS value
  FROM (
    SELECT o.* FROM objects AS o
    WHERE ($1::text = '' OR strpos(lower(o.name), lower($1)) > 0
      OR ($4::boolean AND strpos(lower(o.comment), lower($1)) > 0))
      AND ($2::text IS NULL OR o.schema = $2)
      AND ($3::text[] IS NULL OR o.kind = ANY($3))
      AND ($5::boolean OR (left(o.schema, 3) <> 'pg_' AND o.schema <> 'information_schema'))
    ORDER BY ${OBJECT_ORDER}
    LIMIT $6::integer OFFSET $7::integer
  ) AS o
`

const COLUMNS = `
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'name', a.attname, 'type', pg_catalog.format_type(a.atttypid, a.atttypmod),
    'nullable', NOT (a.attnotnull OR (t.typtype = 'd' AND t.typnotnull)),
    'defaultValue', pg_catalog.pg_get_expr(d.adbin, d.adrelid),
    'comment', pg_catalog.col_description(a.attrelid, a.attnum),
    'primary', EXISTS (
      SELECT 1 FROM pg_catalog.pg_constraint AS pk
      WHERE pk.conrelid = a.attrelid AND pk.contype = 'p' AND a.attnum = ANY(pk.conkey)
    )
  ) ORDER BY a.attnum), '[]')
  FROM pg_catalog.pg_attribute AS a
  JOIN pg_catalog.pg_type AS t ON t.oid = a.atttypid
  LEFT JOIN pg_catalog.pg_attrdef AS d ON d.adrelid = a.attrelid AND d.adnum = a.attnum AND a.attgenerated = ''
  WHERE o.kind <> 'function' AND a.attrelid = o.oid AND a.attnum > 0 AND NOT a.attisdropped
    AND pg_catalog.has_column_privilege(a.attrelid, a.attnum, '${COLUMN_PRIVILEGES}')
`

const FOREIGN_KEYS = `
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'name', fk.conname, 'columns', cols.local_names, 'schema', ns.name, 'table', r.relname,
    'references', cols.target_names
  ) ORDER BY fk.conname, fk.oid), '[]')
  FROM pg_catalog.pg_constraint AS fk
  JOIN pg_catalog.pg_class AS r ON r.oid = fk.confrelid
  JOIN namespaces AS ns ON ns.oid = r.relnamespace
  CROSS JOIN LATERAL (
    SELECT jsonb_agg(a.attname ORDER BY key.pos) AS local_names,
      jsonb_agg(b.attname ORDER BY key.pos) AS target_names
    FROM pg_catalog.generate_subscripts(fk.conkey, 1) AS key(pos)
    JOIN pg_catalog.pg_attribute AS a ON a.attrelid = fk.conrelid AND a.attnum = fk.conkey[key.pos]
    JOIN pg_catalog.pg_attribute AS b ON b.attrelid = fk.confrelid AND b.attnum = fk.confkey[key.pos]
    HAVING bool_and(pg_catalog.has_column_privilege(a.attrelid, a.attnum, '${COLUMN_PRIVILEGES}')
      AND pg_catalog.has_column_privilege(b.attrelid, b.attnum, '${COLUMN_PRIVILEGES}'))
  ) AS cols
  WHERE o.kind <> 'function' AND fk.contype = 'f' AND fk.conrelid = o.oid
`

const INDEXES = `
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'name', r.relname, 'definition', pg_catalog.pg_get_indexdef(i.indexrelid)
  ) ORDER BY r.relname, r.oid), '[]')
  FROM pg_catalog.pg_index AS i
  JOIN pg_catalog.pg_class AS r ON r.oid = i.indexrelid
  WHERE o.kind <> 'function' AND i.indrelid = o.oid AND pg_catalog.has_table_privilege(i.indrelid, 'SELECT')
`

const OBJECT_DETAIL = `${OBJECTS}, selected AS (
  SELECT * FROM objects
  WHERE schema = $1::text AND name = $2::text AND kind = $3::text AND ($4::oid IS NULL OR oid = $4)
  LIMIT 2
)
SELECT jsonb_build_object(
  'object', ${OBJECT}, 'columns', (${COLUMNS}), 'foreignKeys', (${FOREIGN_KEYS}), 'indexes', (${INDEXES}),
  'estimatedRows', CASE WHEN o.estimated_rows >= 0 THEN o.estimated_rows END,
  'ddl', CASE WHEN o.kind = 'function' THEN
    format('CREATE FUNCTION %I.%I(%s) RETURNS %s', o.schema, o.name,
      pg_catalog.pg_get_function_identity_arguments(o.oid), pg_catalog.pg_get_function_result(o.oid))
    ELSE format('CREATE %s %I.%I',
      CASE o.kind WHEN 'materialized' THEN 'MATERIALIZED VIEW' ELSE upper(o.kind) END, o.schema, o.name)
    END
)::text AS value
FROM selected AS o
WHERE (SELECT count(*) FROM selected) = 1
`

async function catalogResult(client: Client, sql: string, params: unknown[]): Promise<unknown> {
  const {
    rows: [row],
  } = await client.query<{ value: string | null }>(
    `SELECT CASE WHEN octet_length(value) <= 2000000 THEN value END AS value FROM (${sql}) AS response`,
    params,
  )
  if (!row) return null
  if (row.value === null) throw new Error('Catalog result too large')
  return JSON.parse(row.value) as unknown
}

export async function schemaPage(client: Client, system: boolean, offset: number) {
  const value = await catalogResult(client, SCHEMA_PAGE, [system, PAGE_SIZE + 1, offset])
  const schemas = DbSchemaPage.shape.schemas.element
    .array()
    .max(PAGE_SIZE + 1)
    .parse(value)
  return DbSchemaPage.parse({ schemas: schemas.slice(0, PAGE_SIZE), more: schemas.length > PAGE_SIZE })
}

type ObjectSearch = {
  q: string
  schema?: string
  types?: DbObjectKind[]
  comments: boolean
  system: boolean
  limit: number
  offset: number
}

export async function objectPage(client: Client, search: ObjectSearch) {
  const { q, schema, types, comments, system, offset } = search
  const limit = Math.min(search.limit, PAGE_SIZE)
  const value = await catalogResult(client, OBJECT_PAGE, [
    q,
    schema ?? null,
    types ?? null,
    comments,
    system,
    limit + 1,
    offset,
  ])
  const objects = DbObject.array()
    .max(limit + 1)
    .parse(value)
  return DbObjectPage.parse({ objects: objects.slice(0, limit), more: objects.length > limit })
}

export async function objectDetail(client: Client, schema: string, name: string, kind: DbObjectKind, oid?: string) {
  const value = await catalogResult(client, OBJECT_DETAIL, [schema, name, kind, oid ?? null])
  return value === null ? null : DbObjectDetail.parse(value)
}
