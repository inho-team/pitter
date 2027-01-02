import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Transfers } from '../src/connections/transfers.js'

let dir: string
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'pitter-together-'))))
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }))

/** Downloads from a server that holds these files. `most` is the largest number of files read at the same time. */
function setup(bodies: Record<string, string>) {
  const seen = { now: 0, most: 0 }
  const files = {
    stat: async (path: string) =>
      bodies[path] === undefined
        ? undefined
        : { kind: 'file', size: bodies[path].length, modifiedAt: 1_700_000_000_000, mode: 0o644 },
    read: async (path: string, _range: unknown, sink: (chunk: Buffer) => Promise<void>) => {
      seen.most = Math.max(seen.most, ++seen.now)
      await sleep(30)
      await sink(Buffer.from(bodies[path]!))
      seen.now--
    },
  }
  const sessions = { find: () => ({ files, home: '/' }), lease: async () => ({ files, release() {} }) }
  const empty = { list: () => [], save() {}, delete() {} }
  const transfers = new Transfers({ transfers: empty, transferPlans: empty } as never, sessions as never)
  const get = (from: string) =>
    transfers.create({ connectionId: 'c', direction: 'down', from: [from], to: dir } as never)
  const states = () =>
    transfers
      .list()
      .map((x) => x.failure ?? x.state)
      .sort()
  return { transfers, seen, get, states }
}

test('two files that want the same new name do not silently replace each other', async () => {
  const s = setup({ '/a/x.txt': 'first', '/b/x.txt': 'second one' })
  await Promise.all([s.get('/a/x.txt'), s.get('/b/x.txt')])
  await vi.waitFor(() => expect(s.states()).toEqual(['done', 'exists']))
  expect(s.seen.most).toBe(1)
  expect(['first', 'second one']).toContain(readFileSync(join(dir, 'x.txt'), 'utf8'))
})

test('different names still move at the same time', async () => {
  const s = setup({ '/a.txt': 'a', '/b.txt': 'b' })
  await Promise.all([s.get('/a.txt'), s.get('/b.txt')])
  await vi.waitFor(() => expect(s.states()).toEqual(['done', 'done']))
  expect(s.seen.most).toBe(2)
  expect(readdirSync(dir).sort()).toEqual(['a.txt', 'b.txt'])
})

test('canceling the one that waits leaves the other alone', async () => {
  const s = setup({ '/a/x.txt': 'first', '/b/x.txt': 'second one' })
  await s.get('/a/x.txt')
  const second = await s.get('/b/x.txt')
  await s.transfers.cancel(second.id)
  await vi.waitFor(() => expect(s.states()).toEqual(['done']))
  expect(readFileSync(join(dir, 'x.txt'), 'utf8')).toBe('first')
})
