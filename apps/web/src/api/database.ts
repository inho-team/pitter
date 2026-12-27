import type { DbConnection, DbConnectionUpdate, DbQuery, DbResult } from '@pitter/protocol'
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
    query: (id: string, q: DbQuery, signal?: AbortSignal) =>
      admin<DbResult>(one(id) + '/query', { ...post(q), signal }),
    cancel: (id: string, job: string) => admin<unknown>(one(id) + '/cancel', post({ id: job })),
  }
}
export type DatabaseClient = ReturnType<typeof databaseClient>
