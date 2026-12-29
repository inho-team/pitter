import { afterEach, beforeEach, expect, test } from 'vitest'
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { localFiles } from '../src/projects/local-files.js'

let scratch: string
let root: string
const files = localFiles(async (id) => {
  if (id !== 'approved') throw new Error('Unregistered')
  return root
})
const args = [undefined, 'approved'] as const
const search = { query: 'hat', regex: false, caseSensitive: false, wholeWord: true }

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'pitter-project-')))
  root = join(scratch, 'plain folder')
  mkdirSync(root)
})
afterEach(() => rmSync(scratch, { recursive: true, force: true }))

test('creates missing parents, preserves occupied names and requires the right delete type', async () => {
  expect(await files.createDir(...args, 'a/b')).toEqual({ state: 'done' })
  expect(await files.create(...args, 'a/c/file')).toEqual({ state: 'done' })
  expect(await files.create(...args, 'a/c/file')).toEqual({ state: 'exists' })
  expect(await files.rename(...args, { from: 'a/c', to: 'a/b' })).toEqual({ state: 'exists' })
  expect(await files.rename(...args, { from: 'a/c', to: 'new' })).toEqual({ state: 'done' })
  await expect(files.remove(...args, { path: 'new', folder: false })).rejects.toThrow()
  expect(await files.list(...args, 'new')).toEqual([{ name: 'file', dir: false, link: false }])
  await files.remove(...args, { path: 'new', folder: true })
  expect(await files.list(...args, '')).toEqual([{ name: 'a', dir: true, link: false }])
})

test('preserves the BOM and CRLF, resolves a save race and accepts a retried save', async () => {
  const path = 'my notes.md'
  const initial = '\uFEFFone\r\n'
  writeFileSync(join(root, path), initial)
  const file = await files.read(...args, path)
  expect(file.content).toBe(initial)
  const a = { path, version: file.version!, content: initial + 'two' }
  const [first, second] = await Promise.all([files.write(...args, a), files.write(...args, { ...a, content: 'late' })])
  expect(second).toEqual({ state: 'conflict', reason: 'changed' })
  expect(first).toEqual({ state: 'saved', version: (await files.read(...args, path)).version })
  expect(await files.write(...args, a)).toEqual(first)
  expect(readFileSync(join(root, path), 'utf8')).toBe(a.content)
  await files.remove(...args, { path, folder: false })
  expect(await files.write(...args, a)).toEqual({ state: 'conflict', reason: 'missing' })
  expect(await files.write(...args, { ...a, recreate: true })).toEqual(first)
})

test('keeps invalid UTF-8, binary and oversized files read-only, and returns exact byte ranges', async () => {
  const path = 'blob'
  const range = { path, offset: 1, length: 3 }
  expect(await files.chunk(...args, range)).toBeUndefined()
  writeFileSync(join(root, path), Buffer.from([255]))
  expect((await files.read(...args, path)).locked).toBe('encoding')
  expect(await files.write(...args, { path, version: 'v', content: '' })).toEqual({
    state: 'conflict',
    reason: 'not-utf8',
  })
  writeFileSync(join(root, path), Buffer.from([0, 1, 2]))
  expect((await files.read(...args, path)).binary).toBe(true)
  expect(await files.chunk(...args, range)).toEqual({ bytes: Buffer.from([1, 2]), size: 3 })
  await expect(files.chunk(...args, { ...range, length: 524289 })).rejects.toThrow()
  writeFileSync(join(root, path), 'x'.repeat(2_000_001))
  const large = await files.read(...args, path)
  expect(large.truncated).toBe(true)
  expect(large.version).toBeUndefined()
})

test('restricts previews to the entry, its containing subfolder and explicit grants', async () => {
  await files.create(...args, 'art/style.css')
  const a = { path: 'art/style.css', entry: 'index.html', offset: 0, length: 100, roots: [] }
  expect(await files.docChunk(...args, a)).toBe('denied')
  expect(await files.docChunk(...args, { ...a, entry: 'art/a.html' })).toMatchObject({ size: 0 })
  expect(await files.docChunk(...args, { ...a, roots: ['art'] })).toMatchObject({ size: 0 })
  expect(await files.docChunk(...args, { ...a, roots: ['ar'] })).toBe('denied')
})

test('rejects unregistered projects, traversal, aliases, nested Git metadata and destructive parent operations', async () => {
  await expect(files.list(undefined, 'other', '')).rejects.toThrow()
  for (const path of [
    '../oops',
    '/tmp/oops',
    'a\\..\\oops',
    'C:/x',
    'x:stream',
    '.git./config',
    'a/.Git/config',
    'git~1/head',
  ]) {
    await expect(files.create(...args, path)).rejects.toThrow()
  }
  mkdirSync(join(root, 'repo', '.git'), { recursive: true })
  await expect(files.remove(...args, { path: 'repo', folder: true })).rejects.toThrow()
  expect(await files.list(...args, 'repo')).toEqual([])
  expect(await files.format(...args, { path: 'a.ts', content: 'x' })).toEqual({ kind: 'skipped' })
})

test('does not follow junctions or read hard links to outside files', async () => {
  writeFileSync(join(scratch, 'hat'), 'hat')
  symlinkSync(scratch, join(root, 'out'), process.platform === 'win32' ? 'junction' : 'dir')
  linkSync(join(scratch, 'hat'), join(root, 'hat'))
  await expect(files.read(...args, 'hat')).rejects.toThrow()
  await expect(files.read(...args, 'out/hat')).rejects.toThrow()
  await expect(files.create(...args, 'out/sub/file')).rejects.toThrow()
  await expect(files.rename(...args, { from: 'out/hat', to: 'stolen' })).rejects.toThrow()
  await expect(files.remove(...args, { path: 'out/hat', folder: false })).rejects.toThrow()
  expect((await files.find(...args, 'hat')).files).toEqual([])
  expect((await files.search(...args, search)).total).toBe(0)
  expect(readFileSync(join(scratch, 'hat'), 'utf8')).toBe('hat')
})

test('matches names and lines, honors case, regexes and cancellation', async () => {
  writeFileSync(join(root, 'Hat.txt'), 'that\nHat\nhat.\n')
  expect((await files.find(...args, 'hat')).files).toEqual([{ path: 'Hat.txt', binary: false }])
  expect((await files.search(...args, search)).files[0]?.matches.map((m) => m.line)).toEqual([2, 3])
  expect((await files.search(...args, { ...search, caseSensitive: true })).total).toBe(1)
  expect((await files.search(...args, { ...search, regex: true, query: '^th.t' })).total).toBe(1)
  expect((await files.search(...args, { ...search, regex: true, query: '(' })).badPattern).toBe(true)
  await expect(files.find(...args, 'hat', AbortSignal.abort())).rejects.toThrow()
  await expect(files.search(...args, search, AbortSignal.abort())).rejects.toThrow()
})
