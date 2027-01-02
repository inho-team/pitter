import { expect, test, vi } from 'vitest'
import { databaseClient } from '../src/api/database.js'

test('sends catalog filters as data and never posts SQL', async () => {
  const admin = vi.fn().mockResolvedValue({ objects: [], more: false })
  const db = databaseClient(admin)
  const signal = new AbortController().signal
  const q = "name&x='a%+_#"
  await db.objects('id/one', 4, { q, types: ['table', 'view'], comments: true, schema: 'A/B' }, signal)
  const [path, init] = admin.mock.calls[0]!
  const url = new URL(path, 'https://example.test')
  expect(url.pathname).toBe('/api/v1/db-connections/id%2Fone/objects')
  expect(Object.fromEntries(url.searchParams)).toEqual({
    q,
    schema: 'A/B',
    revision: '4',
    comments: 'true',
    types: 'table,view',
  })
  expect(init).toEqual({ signal })
})

test('keeps identifiers in their own path segments and rejects malformed details', async () => {
  const admin = vi.fn().mockResolvedValue({})
  const db = databaseClient(admin)
  await expect(db.detail('id', 6, { schema: 'A/B', name: 'a?#', kind: 'view', oid: '76' })).rejects.toThrow()
  const url = new URL(admin.mock.calls[0]![0], 'https://example.test')
  expect(url.pathname).toBe('/api/v1/db-connections/id/objects/A%2FB/a%3F%23')
  expect(Object.fromEntries(url.searchParams)).toEqual({ revision: '6', kind: 'view', oid: '76' })
  await expect(db.detail('id', 6, { schema: 'public', name: '..', kind: 'table' })).rejects.toThrow()
  const dots = new URL(admin.mock.calls[1]![0], 'https://example.test')
  expect(dots.pathname).toBe('/api/v1/db-connections/id/objects')
  expect(dots.searchParams.get('name')).toBe('..')
})

test('rejects malformed schemas and oversized pages at the client boundary', async () => {
  const admin = vi.fn().mockResolvedValueOnce({ schemas: [null], more: false })
  const db = databaseClient(admin)
  await expect(db.schemas('id', 1, {})).rejects.toThrow()
  const table = { schema: 's', name: 't', oid: '4', kind: 'table', comment: null, arguments: null }
  admin.mockResolvedValue({ objects: Array(101).fill(table), more: false })
  await expect(db.objects('id', 1, {})).rejects.toThrow()
})
