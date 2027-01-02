import {
  DbObjectDetail,
  DbObjectPage,
  DbSchemaPage,
  type DbConnection,
  type DbConnectionUpdate,
  type DbObject,
  type DbObjectKind,
  type DbQuery,
  type DbResult,
} from '@pitter/protocol/connection'

type Page = { system?: boolean; offset?: number }
type Search = Page & { q?: string; schema?: string; types?: DbObjectKind[]; comments?: boolean; limit?: number }
type Target = Pick<DbObject, 'schema' | 'name' | 'kind'> & { oid?: string }

function params(revision: number, options: Record<string, string | number | boolean | undefined>) {
  const query = new URLSearchParams({ revision: String(revision) })
  for (const [key, value] of Object.entries(options)) if (value !== undefined) query.set(key, String(value))
  return '?' + query
}

type Admin = <T>(path: string, init?: RequestInit) => Promise<T>
export function databaseClient(admin: Admin) {
  const at = '/api/v1/db-connections'
  const one = (id: string) => at + '/' + encodeURIComponent(id)
  const post = (body: object, method = 'POST') => ({ method, body: JSON.stringify(body) })
  return {
    list: () => admin<DbConnection[]>(at),
    save: (input: DbConnectionUpdate, id?: string) =>
      admin<DbConnection>(id ? one(id) : at, post(input, id ? 'PATCH' : 'POST')),
    remove: (id: string) => admin<unknown>(one(id), { method: 'DELETE' }),
    schemas: async (id: string, revision: number, options: Page, signal?: AbortSignal) =>
      DbSchemaPage.parse(await admin(one(id) + '/schemas' + params(revision, options), { signal })),
    objects: async (id: string, revision: number, options: Search, signal?: AbortSignal) => {
      const query = params(revision, { ...options, types: options.types?.join(',') || undefined })
      return DbObjectPage.parse(await admin(one(id) + '/objects' + query, { signal }))
    },
    detail: async (id: string, revision: number, { schema, name, kind, oid }: Target, signal?: AbortSignal) => {
      // A URL parser removes dot segments even when the dots are percent-encoded.
      const suffix = [schema, name].some((s) => s === '.' || s === '..')
        ? params(revision, { schema, name, kind, oid })
        : '/' + encodeURIComponent(schema) + '/' + encodeURIComponent(name) + params(revision, { kind, oid })
      return DbObjectDetail.parse(await admin(one(id) + '/objects' + suffix, { signal }))
    },
    query: (id: string, q: DbQuery, signal?: AbortSignal) =>
      admin<DbResult>(one(id) + '/query', { ...post(q), signal }),
    cancel: (id: string, job: string) => admin<unknown>(one(id) + '/cancel', post({ id: job })),
  }
}
export type DatabaseClient = ReturnType<typeof databaseClient>
