import { createHash, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { dirname, join, resolve, sep } from 'node:path'
import {
  existsSync,
  lstatSync,
  readFileSync,
  readlinkSync,
  mkdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  chmodSync,
  linkSync,
  realpathSync,
} from '../diagnostics/sync-fs.js'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import type { CheckpointFile, CheckpointResult } from '@pitter/protocol'

export class Blocked extends Error {
  constructor(readonly reason: NonNullable<CheckpointResult['error']>) {
    super(reason)
  }
}
export const digest = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex')
export type FileState = { path: string; sha256: string; mode: number; untracked: boolean }
export type Snapshot = { baseOid: string; branch: string; index: string; files: FileState[] }
export type Contents = Map<string, Buffer>
const run = promisify(execFile)
async function git(root: string, ...args: string[]) {
  // Do not inherit a parent Git hook's repository or index. Disable transports even on older Git.
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_NO_LAZY_FETCH: '1',
    GIT_ALLOW_PROTOCOL: '',
    GIT_TERMINAL_PROMPT: '0',
  }
  for (const key of [
    'GIT_DIR',
    'GIT_COMMON_DIR',
    'GIT_WORK_TREE',
    'GIT_INDEX_FILE',
    'GIT_OBJECT_DIRECTORY',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  ])
    delete env[key]
  const { stdout } = await run(
    'git',
    ['--no-optional-locks', '--no-replace-objects', '-c', 'core.fsmonitor=false', ...args],
    { env, cwd: root, maxBuffer: 32 * 1024 * 1024, timeout: 15000, encoding: 'buffer' },
  )
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(stdout)
}
function destination(root: string, path: string) {
  const parts = path.split('/')
  if (
    parts.some(
      (p) => !p || p === '.' || p === '..' || p.toLowerCase() === '.git' || p.includes('\\') || p.includes(':'),
    ) ||
    !resolve(root, path).startsWith(root + sep)
  )
    throw new Blocked('unsupported')
  let parent = root
  for (const part of parts.slice(0, -1)) {
    parent = join(parent, part)
    const stat = lstatSync(parent, { throwIfNoEntry: false })
    if (stat && !stat.isDirectory()) throw new Blocked('conflict')
  }
  return join(root, path)
}
function read(root: string, path: string, remaining: number) {
  const file = destination(root, path)
  const stat = lstatSync(file, { throwIfNoEntry: false })
  if (!stat) return
  if (stat.size > remaining) throw new Blocked('limit')
  if (stat.isSymbolicLink()) return { data: readlinkSync(file, { encoding: 'buffer' }), mode: -1 }
  if (!stat.isFile()) throw new Blocked('unsupported')
  const data = readFileSync(file)
  if (data.length !== stat.size) throw new Blocked('changed')
  return { data, mode: stat.mode & 0o777 }
}
export async function capture(root: string, limit: number, retain = true) {
  const [gitDir, top, base, branch, index, tracked, extra] = await Promise.all([
    git(root, 'rev-parse', '--absolute-git-dir'),
    git(root, 'rev-parse', '--show-toplevel'),
    git(root, 'rev-parse', '--verify', 'HEAD'),
    git(root, 'rev-parse', '--abbrev-ref', 'HEAD'),
    git(root, 'ls-files', '--stage', '-z'),
    git(root, 'ls-tree', '-rz', '--name-only', 'HEAD'),
    git(root, 'ls-files', '--others', '--exclude-standard', '-z'),
  ])
  if (realpathSync(top.slice(0, -1)) !== realpathSync(root)) throw new Blocked('unsupported')
  if (
    ['MERGE_HEAD', 'REVERT_HEAD', 'CHERRY_PICK_HEAD', 'rebase-apply', 'rebase-merge', 'index.lock'].some((name) =>
      existsSync(join(gitDir.slice(0, -1), name)),
    )
  )
    throw new Blocked('conflict')
  const paths = new Set(tracked.split('\0').filter(Boolean))
  for (const entry of index.split('\0').filter(Boolean)) {
    if (!/^\d+ [a-f0-9]+ 0\t/.test(entry) || entry.startsWith('160000 ')) throw new Blocked('conflict')
    paths.add(entry.slice(entry.indexOf('\t') + 1))
  }
  const untracked = new Set(extra.split('\0').filter(Boolean))
  const files: FileState[] = []
  let count = 0
  const blobs: Contents = new Map()
  for (const path of [...new Set([...paths, ...untracked])].sort()) {
    if (++count % 128 === 0) await new Promise<void>((resolve) => setImmediate(resolve))
    const value = read(root, path, limit)
    if (!value) continue
    limit -= value.data.length
    const sha256 = digest(value.data)
    files.push({ path, sha256, mode: value.mode, untracked: untracked.has(path) })
    if (retain) blobs.set(sha256, value.data)
  }
  return { snap: { baseOid: base.trim(), branch: branch.trim(), index, files }, blobs }
}

async function counts(dir: string, a: Buffer, b: Buffer) {
  await Promise.all([writeFile(join(dir, 'a'), a), writeFile(join(dir, 'b'), b)])
  try {
    await git(dir, 'diff', '--no-index', '--no-ext-diff', '--no-textconv', '--numstat', 'a', 'b')
    return { added: 0, removed: 0 }
  } catch (e) {
    if (!(e instanceof Error) || !('code' in e) || e.code !== 1 || !('stdout' in e)) throw e
    const [plus, minus] = String(e.stdout).split('\t')
    if (plus === '-') return { added: null, removed: null }
    if (!Number.isInteger(Number(plus)) || !Number.isInteger(Number(minus))) throw e
    return { added: Number(plus), removed: Number(minus) }
  }
}
export function changes(before: Snapshot, after: Snapshot) {
  const old = new Map(before.files.map((f) => [f.path, f]))
  const now = new Map(after.files.map((f) => [f.path, f]))
  return [...new Set([...old.keys(), ...now.keys()])].sort().flatMap((path) => {
    const a = old.get(path),
      b = now.get(path)
    if (a?.mode === b?.mode && a?.sha256 === b?.sha256) return []
    if (a?.mode === -1 || b?.mode === -1) throw new Blocked('conflict')
    return [{ path, a, b }]
  })
}
// Compare raw blobs, never invoke a repository's clean filters on working files.
function overlaps(after: Snapshot, paths: Set<string>, blobs: Contents) {
  const stage = new Map<string, { oid: string; executable: boolean }>()
  for (const row of after.index.split('\0').filter(Boolean)) {
    const tab = row.indexOf('\t')
    stage.set(row.slice(tab + 1), { oid: row.slice(0, tab).split(' ')[1]!, executable: row.startsWith('100755 ') })
  }
  const files = new Map(after.files.map((f) => [f.path, f]))
  for (const path of paths) {
    const expected = stage.get(path)
    const file = files.get(path)
    if (!expected && !file) continue
    if (!expected || !file || expected.executable !== !!(file.mode & 0o111)) return true
    const data = blobs.get(file.sha256)!
    const actual = createHash(expected.oid.length === 40 ? 'sha1' : 'sha256')
      .update(`blob ${data.length}\0`)
      .update(data)
      .digest('hex')
    if (actual !== expected.oid) return true
  }
  return false
}
export async function verify(root: string, before: Snapshot, after: Snapshot, blobs: Contents) {
  if (before.branch !== after.branch) throw new Blocked('conflict')
  let commits = 0
  const committed = new Set<string>()
  if (before.baseOid !== after.baseOid) {
    await git(root, 'merge-base', '--is-ancestor', before.baseOid, after.baseOid).catch(() => {
      throw new Blocked('conflict')
    })
    commits = Number(await git(root, 'rev-list', '--count', before.baseOid + '..' + after.baseOid))
    const paths = await git(
      root,
      'diff',
      '--no-ext-diff',
      '--no-renames',
      '--name-only',
      '-z',
      before.baseOid,
      after.baseOid,
    )
    for (const path of paths.split('\0').filter(Boolean)) committed.add(path)
    const staged = await git(
      root,
      'diff',
      '--cached',
      '--no-ext-diff',
      '--no-textconv',
      '--no-renames',
      '--name-only',
      '-z',
      after.baseOid,
    )
    if (staged.split('\0').some((p) => committed.has(p)) || overlaps(after, committed, blobs))
      throw new Blocked('conflict')
  }
  const delta = changes(before, after)
  for (const { path, b } of delta) if (!b) check(root, path, undefined)
  return { delta, committed, commits }
}
export async function preview(root: string, dir: string, before: Snapshot, after: Snapshot, blobs: Contents) {
  const { delta, committed, commits } = await verify(root, before, after, blobs)
  const files: CheckpointFile[] = []
  const work = await mkdtemp(join(dir, 'compare-'))
  try {
    const deleted = new Map(delta.filter((d) => !d.b).map((d) => [d.a!.sha256, d.path]))
    const renamed = new Set<string>()
    for (const { path, a, b } of delta) {
      const oldPath = !a && b ? deleted.get(b.sha256) : undefined
      if (oldPath && b) {
        renamed.add(oldPath)
        deleted.delete(b.sha256)
      }
      const lines = oldPath
        ? { added: 0, removed: 0 }
        : await counts(work, a ? blobs.get(a.sha256)! : Buffer.alloc(0), b ? blobs.get(b.sha256)! : Buffer.alloc(0))
      files.push({
        path,
        ...(oldPath ? { oldPath } : {}),
        kind: oldPath ? 'renamed' : !a ? 'added' : !b ? 'deleted' : 'modified',
        ...lines,
        committed: committed.has(path) || committed.has(oldPath ?? ''),
      })
    }
    return { files: files.filter((f) => !renamed.has(f.path)), commits }
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

function check(root: string, path: string, expected: FileState | undefined) {
  const value = read(root, path, Number.MAX_SAFE_INTEGER)
  if (value?.mode !== expected?.mode || (value && digest(value.data) !== expected?.sha256)) throw new Blocked('changed')
}
export function restore(root: string, target: Snapshot, current: Snapshot, blobs: Contents) {
  const delta = changes(target, current)
  for (const { path, b } of delta) check(root, path, b)
  const backups: { file: string; backup?: string; written?: FileState }[] = []
  try {
    for (const { path, a, b } of delta) {
      const file = destination(root, path)
      const backup = join(dirname(file), '.pitter-' + randomUUID())
      check(root, path, b)
      if (b) {
        renameSync(file, backup)
        backups.push({ file, backup })
        check(root, backup.slice(root.length + 1), b)
      } else backups.push({ file })
      if (a) {
        mkdirSync(dirname(file), { recursive: true })
        const temp = join(dirname(file), '.pitter-' + randomUUID())
        try {
          writeFileSync(temp, blobs.get(a.sha256)!, { flag: 'wx', mode: a.mode })
          chmodSync(temp, a.mode)
          linkSync(temp, file)
          backups.at(-1)!.written = a
        } finally {
          if (existsSync(temp)) unlinkSync(temp)
        }
      }
    }
  } catch (e) {
    for (const { file, backup, written } of backups.reverse()) {
      try {
        if (written) {
          check(root, written.path, written)
          unlinkSync(file)
        }
        if (backup) {
          linkSync(backup, file)
          unlinkSync(backup)
        }
      } catch {
        /* Keep the backup if another writer took the path. */
      }
    }
    throw e
  }
  for (const { backup } of backups) if (backup) unlinkSync(backup)
}
