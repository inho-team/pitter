import type { DbObject, DbObjectKind } from '@pitter/protocol'
import type { DatabaseClient } from '../api/database.js'

export const catalogPageSize = 100
export const catalogKinds = ['table', 'view', 'materialized', 'function'] as const satisfies readonly DbObjectKind[]

export type CatalogTarget = Pick<DbObject, 'schema' | 'name' | 'kind'> & Partial<Pick<DbObject, 'oid'>>
export type CatalogObjects = {
  q?: string
  schema?: string
  types?: DbObjectKind[]
  comments?: boolean
  system: boolean
  offset: number
}

export function createDbCatalog(client: DatabaseClient, id: string, revision: number) {
  const schemas = cache((options: { system: boolean; offset: number }, signal) =>
    client.schemas(id, revision, options, signal),
  )
  const objects = cache((options: CatalogObjects, signal) =>
    client.objects(id, revision, { ...options, limit: catalogPageSize }, signal),
  )
  const detail = cache(
    ({ schema, name, kind, oid }: CatalogTarget, signal) =>
      client.detail(id, revision, { schema, name, kind, oid }, signal),
    ({ schema, name, kind, oid }) => JSON.stringify([schema, name, kind, oid]),
  )
  return {
    schemas: schemas.read,
    objects: objects.read,
    detail: detail.read,
    snapshot: () => ({
      schemas: [...new Set(schemas.values().flatMap((page) => page.schemas))],
      objects: objects.values().flatMap((page) => page.objects),
      details: detail.values().reverse(),
    }),
  }
}

export type DbCatalog = ReturnType<typeof createDbCatalog>

function cache<Request, Value>(
  load: (request: Request, signal: AbortSignal) => Promise<Value>,
  key: (request: Request) => string = JSON.stringify,
) {
  const entries = new Map<string, Value>()
  async function read(request: Request, signal: AbortSignal) {
    const id = key(request)
    const hit = entries.get(id)
    if (hit !== undefined) return hit

    const value = await load(request, signal)
    if (!signal.aborted) {
      entries.set(id, value)
      if (entries.size > 64) entries.delete(entries.keys().next().value!)
    }
    return value
  }
  return { read, values: () => [...entries.values()] }
}
