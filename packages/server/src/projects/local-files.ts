import { formatText, type Formatter } from './local-formatter.js'
import { isUtf8 } from 'node:buffer'
import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import {
  accessSync,
  fchmodSync,
  closeSync,
  linkSync,
  mkdirSync,
  openSync,
  readdirSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from '../diagnostics/sync-fs.js'
import { dirname, join } from 'node:path'
import type { ChangeFileResult, FileContent, WriteFileResult } from '@pitter/protocol'
import type { FormatFileRequest, SearchTextRequest, DeleteFileRequest, RenameFileRequest } from '@pitter/protocol'
import { allowedName, denied, readBytes, target, textLimit, validPath, type Range } from './local-files-path.js'
import { findFiles, searchFiles } from './local-files-search.js'

type Write = { path: string; content: string; version: string; recreate?: boolean }
type DocumentRange = Range & { entry: string; roots: string[] }
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

function read(root: string, path: string): FileContent {
  const got = readBytes(root, { path, offset: 0, length: textLimit })
  if (!got) throw new Error('That file does not exist.')
  const { bytes, size } = got
  const truncated = bytes.length < size
  const file = { path, content: '', size, truncated }
  if (bytes.includes(0)) return { ...file, binary: true }
  if (truncated) {
    file.content = new TextDecoder('utf8', { ignoreBOM: true }).decode(bytes, { stream: true })
    return file
  }
  file.content = bytes.toString()
  return isUtf8(bytes) ? { ...file, version: hash(bytes) } : { ...file, locked: 'encoding' }
}

function save(root: string, a: Write): WriteFileResult {
  const bytes = Buffer.from(a.content)
  if (bytes.length > textLimit || bytes.includes(0) || bytes.toString() !== a.content) denied()
  const version = hash(bytes)
  const saved = { state: 'saved', version } as const
  const changed = { state: 'conflict', reason: 'changed' } as const
  const current = readBytes(root, { path: a.path, offset: 0, length: textLimit })
  if (!current && !a.recreate) return { state: 'conflict', reason: 'missing' }
  if (current) {
    if (current.size !== current.bytes.length) return changed
    if (!isUtf8(current.bytes) || current.bytes.includes(0)) return { state: 'conflict', reason: 'not-utf8' }
    if (bytes.equals(current.bytes)) return saved
    if (hash(current.bytes) !== a.version) return changed
  }
  const { file } = target(root, a.path, !current)
  if (current) accessSync(file, constants.W_OK)
  const temp = join(dirname(file), '.pitter-save-' + randomUUID())
  const fd = openSync(temp, 'wx', 0o600)
  try {
    try {
      writeFileSync(fd, bytes)
      if (current) fchmodSync(fd, current.mode & 0o777)
    } finally {
      closeSync(fd)
    }
    if (current) {
      const latest = readBytes(root, { path: a.path, offset: 0, length: 0 })
      if (latest?.version !== current.version) return changed
      renameSync(temp, file)
    } else {
      linkSync(temp, file)
    }
    return saved
  } finally {
    rmSync(temp, { force: true })
  }
}

function create(root: string, path: string, folder: boolean): ChangeFileResult {
  const { file, info } = target(root, path, true)
  if (info) return { state: 'exists' }
  if (folder) mkdirSync(file)
  else closeSync(openSync(file, 'wx'))
  return { state: 'done' }
}

function verifyTree(root: string, path: string) {
  const pending = [path]
  while (pending.length) {
    const item = pending.pop()!
    const { file, info } = target(root, item)
    if (!info) denied()
    if (info.isDirectory()) {
      for (const name of readdirSync(file)) pending.push(item + '/' + name)
    }
  }
}

function rename(root: string, from: string, to: string): ChangeFileResult {
  const source = target(root, from)
  if (source.info?.isDirectory()) verifyTree(root, from)
  const dest = target(root, to)
  if (dest.info) return { state: 'exists' }
  renameSync(source.file, dest.file)
  return { state: 'done' }
}

function remove(root: string, path: string, folder: boolean) {
  const { file, info } = target(root, path)
  if (!info || info.isDirectory() !== folder) denied()
  if (!folder) return unlinkSync(file)
  verifyTree(root, path)
  rmSync(file, { recursive: true })
}

export const FILE_CHUNK_BYTES = 512 * 1024
function chunk(root: string, a: Range) {
  if (
    !Number.isSafeInteger(a.offset) ||
    a.offset < 0 ||
    !Number.isSafeInteger(a.length) ||
    a.length < 1 ||
    a.length > FILE_CHUNK_BYTES
  )
    denied()
  return readBytes(root, a)
}

function document(root: string, a: DocumentRange) {
  if (!validPath(a.entry) || !validPath(a.path)) return 'denied'
  const folder = a.entry.slice(0, Math.max(0, a.entry.lastIndexOf('/')))
  const allowed = [folder, ...a.roots].some((p) => validPath(p) && a.path.startsWith(p + '/'))
  if (a.path !== a.entry && !allowed) return 'denied'
  try {
    const got = chunk(root, a)
    if (!got) return 'missing'
    const { bytes, size, version } = got
    return { bytes, size, version }
  } catch {
    return 'denied'
  }
}

export function localFiles(
  root: (worktreeId: string) => Promise<string>,
  formatter?: (id: string) => Promise<Formatter | undefined>,
) {
  async function run<T>(id: string, operation: (dir: string) => T | Promise<T>, signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted()
    const dir = await root(id)
    try {
      signal?.throwIfAborted()
      return await operation(dir)
    } catch (error) {
      signal?.throwIfAborted()
      if (error instanceof Error && 'code' in error) {
        if (error.code === 'ENOENT') throw new Error('That file does not exist.')
        denied()
      }
      throw error
    }
  }
  return {
    list: (id: string, path: string) =>
      run(id, (dir) => {
        const folder = path === '' ? dir : target(dir, path).file
        return readdirSync(folder, { withFileTypes: true })
          .filter((e) => allowedName(e.name) && (e.isFile() || e.isDirectory() || e.isSymbolicLink()))
          .map((e) => ({ name: e.name, dir: e.isDirectory(), link: e.isSymbolicLink() }))
          .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name))
      }),
    read: (id: string, path: string) => run(id, (dir) => read(dir, path)),
    format: (id: string, a: Omit<FormatFileRequest, 'worktree'>) =>
      run(id, async (dir) => formatText(dir, a, await formatter?.(id))),
    chunk: (id: string, a: Range, signal?: AbortSignal) =>
      run(
        id,
        (dir) => {
          const got = chunk(dir, a)
          return got && { bytes: got.bytes, size: got.size }
        },
        signal,
      ),
    docChunk: (id: string, a: DocumentRange, signal?: AbortSignal) => run(id, (dir) => document(dir, a), signal),
    write: (id: string, a: Write) => run(id, (dir) => save(dir, a)),
    create: (id: string, path: string) => run(id, (dir) => create(dir, path, false)),
    createDir: (id: string, path: string) => run(id, (dir) => create(dir, path, true)),
    rename: (id: string, a: Omit<RenameFileRequest, 'worktree'>) => run(id, (dir) => rename(dir, a.from, a.to)),
    remove: (id: string, a: Omit<DeleteFileRequest, 'worktree'>) => run(id, (dir) => remove(dir, a.path, a.folder)),
    find: (id: string, query: string, signal?: AbortSignal) => run(id, (dir) => findFiles(dir, query, signal), signal),
    search: (id: string, a: Omit<SearchTextRequest, 'worktree'>, signal?: AbortSignal) =>
      run(id, (dir) => searchFiles(dir, a, signal), signal),
  }
}
