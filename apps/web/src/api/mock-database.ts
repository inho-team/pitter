import type { DbConnection, DbObject } from '@pitter/protocol'
import type { DatabaseClient } from './database.js'
const sample: DbObject = { schema: 'public', name: 'sample', kind: 'table', oid: '1', comment: null, arguments: null }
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
    schemas: async () => ({ schemas: ['public'], more: false }),
    objects: async (_id, _revision, { q, types, schema, offset }) => {
      const match =
        !offset &&
        (!schema || schema === sample.schema) &&
        (!types?.length || types.includes(sample.kind)) &&
        (!q || sample.name.includes(q.toLowerCase()))
      return { objects: match ? [sample] : [], more: false }
    },
    detail: async () => ({
      object: sample,
      columns: [
        { name: 'id', type: 'integer', nullable: false, primary: true, defaultValue: null, comment: null },
        { name: 'title', type: 'text', nullable: true, primary: false, defaultValue: null, comment: null },
      ],
      foreignKeys: [],
      indexes: [{ name: 'sample_pkey', definition: 'CREATE UNIQUE INDEX sample_pkey ON public.sample (id)' }],
      estimatedRows: 1,
      ddl: 'CREATE TABLE public.sample (id integer PRIMARY KEY, title text)',
    }),
    query: async () => ({
      columns: ['name'],
      rows: [['1']],
      truncated: 0,
      elapsedMs: 4,
      affected: 1,
    }),
    cancel: async () => undefined,
  }
}
