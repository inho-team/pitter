import { mkdtempSync, realpathSync as nativeRealpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync as NativeDatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  enterSyncCall,
  exitSyncCall,
  longestSyncCall,
  resetSyncCalls,
  type FsSyncLabel,
} from '../src/diagnostics/sync-calls.js'
import { readFileSync, realpathSync } from '../src/diagnostics/sync-fs.js'
import { DatabaseSync } from '../src/diagnostics/sync-sqlite.js'

beforeEach(() => {
  vi.spyOn(performance, 'now').mockReturnValue(0)
})
afterEach(() => {
  resetSyncCalls(Infinity)
  vi.restoreAllMocks()
})

it('retains the largest part of a call overlapping the tick deadline', () => {
  const now = vi.mocked(performance.now)
  resetSyncCalls(100)
  now.mockReturnValueOnce(0).mockReturnValueOnce(10)
  exitSyncCall(enterSyncCall(), 'fs', 'readFileSync')
  expect(longestSyncCall()).toBeUndefined()

  now.mockReturnValueOnce(20).mockReturnValueOnce(110)
  exitSyncCall(enterSyncCall(), 'fs', 'readFileSync')
  now.mockReturnValueOnce(115).mockReturnValueOnce(135)
  exitSyncCall(enterSyncCall(), 'sqlite', 'DatabaseSync.exec')
  expect(longestSyncCall()).toEqual({ source: 'sqlite', label: 'DatabaseSync.exec', overlapMs: 20 })

  resetSyncCalls(200)
  expect(longestSyncCall()).toBeUndefined()
  resetSyncCalls(Infinity)
  expect(enterSyncCall()).toBeUndefined()
})

it('limits nested measurements and releases depth as calls return', () => {
  const now = vi.mocked(performance.now)
  resetSyncCalls(30)
  const starts = Array.from({ length: 8 }, () => enterSyncCall())
  expect(starts).toEqual(Array(8).fill(0))
  expect(enterSyncCall()).toBeUndefined()

  now.mockReturnValue(50)
  exitSyncCall(starts.pop(), 'sqlite', 'DatabaseSync.prepare')
  expect(longestSyncCall()).toEqual({ source: 'sqlite', label: 'DatabaseSync.prepare', overlapMs: 20 })
  const next = enterSyncCall()
  expect(next).toBe(50)
  exitSyncCall(next, 'fs', 'writeFileSync')
  for (const startedAt of starts.reverse()) exitSyncCall(startedAt, 'fs', 'readFileSync')
})

it('discards labels outside the API allowlist', () => {
  resetSyncCalls(5)
  vi.mocked(performance.now).mockReturnValueOnce(0).mockReturnValueOnce(20)
  exitSyncCall(enterSyncCall(), 'fs', '/private/client.txt' as FsSyncLabel)
  expect(longestSyncCall()).toBeUndefined()
})

it('filesystem wrappers preserve text and native buffer overloads and report API names', () => {
  const folder = mkdtempSync(join(tmpdir(), 'pitter-stall-'))
  try {
    const path = join(folder, 'private-client.txt')
    writeFileSync(path, 'private contents')
    resetSyncCalls(5)
    const now = vi.mocked(performance.now)
    now.mockReturnValueOnce(0).mockReturnValueOnce(20)
    const text: string = readFileSync(path, 'utf8')
    expect(text).toBe('private contents')
    expect(longestSyncCall()).toEqual({ source: 'fs', label: 'readFileSync', overlapMs: 15 })

    resetSyncCalls(5)
    now.mockReturnValueOnce(0).mockReturnValueOnce(20)
    const native: Buffer = realpathSync.native(path, { encoding: 'buffer' })
    expect(native.toString()).toBe(nativeRealpathSync.native(path))
    expect(longestSyncCall()).toEqual({ source: 'fs', label: 'realpathSync.native', overlapMs: 15 })
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

it('SQLite wrappers preserve native statements and record thrown calls by API name', () => {
  const db = new DatabaseSync(':memory:')
  try {
    expect(db).toBeInstanceOf(NativeDatabaseSync)
    const now = vi.mocked(performance.now)
    resetSyncCalls(5)
    now.mockReturnValueOnce(0).mockReturnValueOnce(20)
    const statement = db.prepare('SELECT ? AS value')
    expect(statement.get('private contents')?.value).toBe('private contents')
    expect(longestSyncCall()).toEqual({ source: 'sqlite', label: 'DatabaseSync.prepare', overlapMs: 15 })

    resetSyncCalls(5)
    now.mockReturnValueOnce(0).mockReturnValueOnce(20)
    expect(() => db.exec('SELECT FROM private_client')).toThrow()
    expect(longestSyncCall()).toEqual({ source: 'sqlite', label: 'DatabaseSync.exec', overlapMs: 15 })
  } finally {
    db.close()
  }
})
