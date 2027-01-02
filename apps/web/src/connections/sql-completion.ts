import type { DbColumn, DbObject, DbObjectDetail } from '@pitter/protocol'
import { readSqlContext, type SqlReference } from './sql-context.js'

export type SqlCatalog = {
  schemas: readonly string[]
  objects: readonly DbObject[]
  details: readonly DbObjectDetail[]
}

export type SqlSuggestion = {
  label: string
  insert: string
  kind: 'keyword' | 'schema' | 'table' | 'view' | 'materialized' | 'column' | 'join'
  column?: DbColumn
  foreign?: boolean
}

type SqlContext = NonNullable<ReturnType<typeof readSqlContext>>
type Relation = DbObject & { kind: 'table' | 'view' | 'materialized' }
type CatalogReference = { relation: Relation; qualifier: string; detail: DbObjectDetail | undefined }

const maxSuggestions = 100
const keywords =
  'SELECT FROM WHERE JOIN LEFT RIGHT INNER OUTER FULL CROSS ON USING AS GROUP ORDER BY HAVING LIMIT OFFSET DISTINCT AND OR NOT IN NULL IS BETWEEN LIKE ASC DESC UNION WITH VALUES INSERT UPDATE SET RETURNING'.split(
    ' ',
  )
const destructive = new Set(['DROP', 'TRUNCATE', 'DELETE'])
const reserved = new Set(
  `all analyse analyze and any array as asc asymmetric authorization binary both case cast check collate collation column concurrently constraint create cross current_catalog current_date current_role current_schema current_time current_timestamp current_user default deferrable desc distinct do else end except false fetch for foreign freeze from full grant group having ilike in initially inner intersect into is isnull join lateral leading left like limit localtime localtimestamp natural not notnull null offset on only or order outer overlaps placing primary references returning right select session_user similar some symmetric system_user table tablesample then to trailing true union unique user using variadic verbose when where window with`.split(
    ' ',
  ),
)

function quoteIdentifier(name: string) {
  return /^[a-z_][a-z0-9_]*$/.test(name) && !reserved.has(name) ? name : `"${name.replaceAll('"', '""')}"`
}

function isRelation(object: DbObject): object is Relation {
  return object.kind !== 'function'
}

function catalogRelations(catalog: SqlCatalog) {
  const unique = new Map<string, Relation>()
  for (const object of [...catalog.objects, ...catalog.details.map(({ object }) => object)]) {
    if (isRelation(object)) unique.set(`${object.schema}\0${object.name}`, object)
  }
  return [...unique.values()]
}

function namesMatch(left: { schema: string; name: string }, right: { schema: string; name: string }) {
  return left.schema === right.schema && left.name === right.name
}

function resolveRelation(relations: Relation[], name: string, schema?: string) {
  if (schema !== undefined) return relations.find((relation) => relation.schema === schema && relation.name === name)
  const matches = relations.filter((relation) => relation.name === name)
  return matches.find((relation) => relation.schema === 'public') ?? (matches.length === 1 ? matches[0] : undefined)
}

function detailFor(catalog: SqlCatalog, relation: Relation) {
  return catalog.details.find((detail) => namesMatch(detail.object, relation))
}

function resolveReference(catalog: SqlCatalog, relations: Relation[], ref: SqlReference): CatalogReference | undefined {
  const relation = resolveRelation(relations, ref.name, ref.schema)
  if (!relation) return undefined
  const name = quoteIdentifier(ref.alias ?? ref.name)
  const qualifier = ref.schema && !ref.alias ? `${quoteIdentifier(ref.schema)}.${name}` : name
  return { relation, detail: detailFor(catalog, relation), qualifier }
}

function* columnSuggestions(detail: DbObjectDetail | undefined): Generator<SqlSuggestion> {
  if (!detail) return
  const foreignColumns = new Set(detail.foreignKeys.flatMap((key) => key.columns))
  for (const column of detail.columns) {
    yield {
      kind: 'column',
      label: column.name,
      insert: quoteIdentifier(column.name),
      column,
      foreign: foreignColumns.has(column.name),
    }
  }
}

function* objectSuggestions(relations: Relation[], schema?: string): Generator<SqlSuggestion> {
  for (const relation of relations) {
    if (schema !== undefined && relation.schema !== schema) continue
    const local = schema !== undefined || relation.schema === 'public'
    const label = local ? relation.name : `${relation.schema}.${relation.name}`
    const name = quoteIdentifier(relation.name)
    yield { kind: relation.kind, label, insert: local ? name : `${quoteIdentifier(relation.schema)}.${name}` }
  }
}

function* joinConditions(from: CatalogReference, to: CatalogReference): Generator<SqlSuggestion> {
  for (const key of from.detail?.foreignKeys ?? []) {
    if (key.schema !== to.relation.schema || key.table !== to.relation.name) continue
    const expression = key.columns
      .map(
        (column, index) =>
          `${from.qualifier}.${quoteIdentifier(column)} = ${to.qualifier}.${quoteIdentifier(key.references[index]!)}`,
      )
      .join(' AND ')
    yield { kind: 'join', label: expression, insert: expression }
  }
}

function* joinSuggestions(context: SqlContext, catalog: SqlCatalog, relations: Relation[]): Generator<SqlSuggestion> {
  const { join, references } = context
  const joined = references[join]
  if (!joined) return
  const target = resolveReference(catalog, relations, joined)
  if (!target) return
  for (const reference of references.slice(0, join).reverse()) {
    const other = resolveReference(catalog, relations, reference)
    if (!other) continue
    yield* joinConditions(target, other)
    yield* joinConditions(other, target)
  }
}

function* qualifiedSuggestions(
  context: SqlContext,
  catalog: SqlCatalog,
  relations: Relation[],
): Generator<SqlSuggestion> {
  const [first, second] = context.qualifiers
  if (first === undefined || context.qualifiers.length > 2) return
  if (context.relation && second === undefined) {
    yield* objectSuggestions(relations, first)
    return
  }
  const ref = context.references.find((ref) =>
    second === undefined
      ? (ref.alias ?? ref.name) === first
      : !ref.alias && ref.schema === first && ref.name === second,
  )
  const relation = ref
    ? resolveRelation(relations, ref.name, ref.schema)
    : resolveRelation(relations, second ?? first, second === undefined ? undefined : first)
  if (relation) yield* columnSuggestions(detailFor(catalog, relation))
  if (!ref && second === undefined) yield* objectSuggestions(relations, first)
}

function* suggestions(context: SqlContext, catalog: SqlCatalog, relations: Relation[]): Generator<SqlSuggestion> {
  if (context.qualifiers.length > 0) {
    yield* qualifiedSuggestions(context, catalog, relations)
    return
  }

  yield* joinSuggestions(context, catalog, relations)
  if (!context.quoted) {
    for (const word of keywords) yield { kind: 'keyword', label: word, insert: word }
  }
  yield* objectSuggestions(relations)
  for (const name of catalog.schemas) yield { kind: 'schema', label: name, insert: quoteIdentifier(name) }
  if (!context.quoted) {
    for (const word of destructive) yield { kind: 'keyword', label: word, insert: word }
  }
}

function matches(candidate: SqlSuggestion, prefix: string, quoted: boolean) {
  if (quoted) return candidate.label.startsWith(prefix)
  if (!prefix) return true
  if (candidate.kind === 'keyword' || candidate.kind === 'join') {
    return candidate.insert.toLowerCase().startsWith(prefix)
  }
  return candidate.label.toLowerCase().startsWith(prefix) || candidate.insert.toLowerCase().startsWith(prefix)
}

function rankedSuggestions(candidates: Iterable<SqlSuggestion>, context: SqlContext, recent: readonly string[]) {
  const prefix = context.quoted ? context.prefix : context.prefix.toLowerCase()
  const ranks = new Map(recent.map((insert, index) => [insert, index] as const).reverse())
  const seen = new Set<string>()
  const joins: SqlSuggestion[] = []
  const reused: { rank: number; item: SqlSuggestion }[] = []
  const regular: SqlSuggestion[] = []
  const dangerous: SqlSuggestion[] = []
  for (const item of candidates) {
    const key = `${item.kind}\0${item.insert}`
    if (seen.has(key) || !matches(item, prefix, context.quoted)) continue
    seen.add(key)
    const rank = ranks.get(item.insert)
    if (item.kind === 'keyword' && destructive.has(item.insert)) {
      dangerous.push(item)
    } else if (item.kind === 'join') {
      if (joins.length < maxSuggestions) joins.push(item)
    } else if (rank !== undefined) {
      reused.push({ rank, item })
    } else if (regular.length < maxSuggestions) {
      regular.push(item)
    }
  }
  reused.sort((left, right) => left.rank - right.rank)
  return [...joins, ...reused.map(({ item }) => item), ...regular, ...dangerous].slice(0, maxSuggestions)
}

export function completeSql(sql: string, caret: number, catalog: SqlCatalog, recent: readonly string[] = []) {
  const position = Math.max(0, Math.min(caret, sql.length))
  const context = readSqlContext(sql, position)
  if (!context) return { start: position, end: position, items: [] }
  const items = rankedSuggestions(suggestions(context, catalog, catalogRelations(catalog)), context, recent)
  return { start: context.start, end: context.end, items }
}
