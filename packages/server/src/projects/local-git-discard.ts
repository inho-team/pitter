import { createHash } from 'node:crypto'
import { existsSync, lstatSync } from 'node:fs'
import type { DiscardRequest, DiscardableChange, GitChange } from '@pitter/protocol'
import { DiscardChanged } from './discard.js'
import { Repository, failed, tooLarge, fields } from './local-git-command.js'
import { status } from './local-git-status.js'

async function indexChanges(git: Repository) {
  const rows = fields(
    await git.text(
      'diff',
      '--cached',
      '--no-ext-diff',
      '--no-textconv',
      '--no-renames',
      '--raw',
      '--no-abbrev',
      '-z',
      '--',
    ),
  )
  const entries = new Map<string, string>()
  for (let i = 0; i < rows.length; i += 2) entries.set(rows[i + 1]!, rows[i]!)
  return entries
}

function stamp(git: Repository, path: string) {
  const stat = lstatSync(git.file(path), { throwIfNoEntry: false, bigint: true })
  return stat ? [stat.ino, stat.ctimeNs, stat.size, stat.mode].join('/') : null
}

// Status can omit edits to assume-unchanged and skip-worktree entries.
function matchesIndex(git: Repository, path: string, bytes: Buffer, entry?: string) {
  if (!entry) return false
  const [, mode, , oid] = entry.split(' ')
  const stat = lstatSync(git.file(path), { throwIfNoEntry: false })
  if (!stat) return mode === '000000'
  if (mode !== (stat.mode & 0o100 ? '100755' : '100644') || !oid) return false
  const actual = createHash(oid.length === 64 ? 'sha256' : 'sha1')
    .update('blob ' + bytes.length + '\0')
    .update(bytes)
    .digest('hex')
  return actual === oid
}

async function fingerprint(git: Repository, change: GitChange, head: string | null, index: Map<string, string>) {
  const before = stamp(git, change.path)
  if (change.oldPath) git.file(change.oldPath)
  const bytes = await git.working(change.path)
  if (bytes === tooLarge || stamp(git, change.path) !== before) return
  const hash = createHash('sha256')
    .update(JSON.stringify([head, change, index.get(change.path), before]))
    .update(bytes)
  return {
    file: { ...change, token: hash.digest('hex') },
    matches: change.area !== 'staged' || matchesIndex(git, change.path, bytes, index.get(change.path)),
  }
}

export async function preview(git: Repository) {
  const [{ changes, head }, index] = await Promise.all([status(git), indexChanges(git)])
  const files: DiscardableChange[] = []
  for (const c of changes) {
    if (c.conflict) continue
    const file = await fingerprint(git, c, head, index).catch(() => undefined)
    if (file) files.push(file.file)
  }
  return files
}

function preserveWorking(
  git: Repository,
  missing: string | undefined,
  names: string[],
  files: DiscardRequest['files'],
  changes: GitChange[],
  matches: boolean,
) {
  if (!matches && !files.some((f) => f.path === names[0] && f.area !== 'staged')) return true
  const recreated =
    missing && existsSync(git.file(missing)) && !files.some((f) => f.area === 'untracked' && f.path === missing)
  return (
    recreated ||
    changes.some(
      (x) =>
        x.area !== 'staged' && names.includes(x.path) && !files.some((f) => f.area === x.area && f.path === x.path),
    )
  )
}

async function verifyReviewed(
  git: Repository,
  head: string | null,
  index: Map<string, string>,
  reviewed: Map<string, string | null>,
) {
  const latest = await indexChanges(git)
  if (
    head !== (await git.head()) ||
    [...reviewed.keys()].some((path) => latest.get(path) !== index.get(path)) ||
    [...reviewed].some(([path, before]) => stamp(git, path) !== before)
  )
    throw new DiscardChanged(await preview(git))
}

export async function discardChecked(git: Repository, files: DiscardRequest['files']) {
  const [{ changes, head }, index] = await Promise.all([status(git), indexChanges(git)])
  const kept: string[] = [],
    restore: string[] = [],
    clean: string[] = [],
    unstage: string[] = [],
    both: string[] = []
  if (!files.length) throw failed()
  const reviewed = new Map<string, string | null>()
  for (const f of files) {
    const c = changes.find((c) => c.path === f.path && c.area === f.area && !c.conflict)
    if (!c) throw new DiscardChanged(await preview(git))
    reviewed.set(c.path, stamp(git, c.path))
    const result = await fingerprint(git, c, head, index).catch(() => undefined)
    if (!result || result.file.token !== f.token) throw new DiscardChanged(await preview(git))
    if (c.area === 'untracked') clean.push(c.path)
    else if (c.area === 'unstaged') restore.push(c.path)
    else {
      const names = c.oldPath ? [c.path, c.oldPath] : [c.path]
      const missing = c.oldPath ?? (c.status === 'D' ? c.path : undefined)
      if (missing) reviewed.set(missing, stamp(git, missing))
      if (preserveWorking(git, missing, names, files, changes, result.matches)) {
        kept.push(c.path)
        unstage.push(...names)
      } else if (!head) {
        unstage.push(c.path)
        clean.push(c.path)
      } else both.push(...names)
    }
  }
  await verifyReviewed(git, head, index, reviewed)
  if (restore.length) await git.text('restore', '--worktree', '--', ...restore)
  if (unstage.length) await git.text('reset', '-q', '--', ...unstage)
  if (clean.length) await git.text('clean', '-f', '--', ...clean)
  if (both.length) await git.text('restore', '--staged', '--worktree', '--source=' + head, '--', ...both)
  return { kept }
}

export async function discardPaths(git: Repository, a: { paths: string[]; stagedPaths: string[] }) {
  const files = await preview(git)
  const chosen = files.filter((f) => (f.area === 'staged' ? a.stagedPaths.includes(f.path) : a.paths.includes(f.path)))
  if (
    a.paths.some((path) => !chosen.some((f) => f.area !== 'staged' && f.path === path)) ||
    a.stagedPaths.some((path) => !chosen.some((f) => f.area === 'staged' && (f.path === path || f.oldPath === path)))
  )
    throw failed()
  return discardChecked(git, chosen)
}
