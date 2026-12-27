import type { DbConnection } from '@pitter/protocol'
import type { DatabaseClient } from './database.js'
export function mockDatabase(): DatabaseClient {
  const items = new Map<string, DbConnection>()
  return {
    list: async () => [...items.values()],
    save: async ({ secrets, ...fields }, id = crypto.randomUUID()) => {
      const prev = items.get(id)
      const saved = { password: false, privateKey: false, passphrase: false, ...prev?.saved }
      for (const key of ['password', 'privateKey', 'passphrase'] as const)
        if (secrets?.[key] !== undefined) saved[key] = !!secrets[key]
      const c = { ...fields, saved, id, revision: (prev?.revision ?? 0) + 1, createdAt: prev?.createdAt ?? Date.now() }
      items.set(id, c)
      return c
    },
    remove: async (id) => items.delete(id),
    query: async (_id, q) => ({
      columns: ['name'],
      rows: [[q.sql.includes('schemata') ? 'public' : q.sql.includes('information_schema.tables') ? 'sample' : '1']],
      truncated: 0,
      elapsedMs: 4,
      affected: 1,
    }),
    cancel: async () => undefined,
  }
}
