import { createHash } from 'node:crypto'
import { lstatSync } from '../diagnostics/sync-fs.js'
import { join } from 'node:path'
import type { GitStatus, GitChange, GitCompareFile, GitCompare, ConflictFix } from '@pitter/protocol'
import { Repository, fields, failed } from './local-git-command.js'

const conflicts = new Map<string, ConflictFix[]>([
  ['UU', ['resolved']],
  ['AA', ['resolved']],
  ['DD', ['delete']],
  ...(['DU', 'UD', 'AU', 'UA'] as const).map((key): [string, ConflictFix[]] => [key, ['keep', 'delete']]),
])

function changeStatus(code: string): GitCompareFile['status'] {
  switch (code) {
    case 'A':
    case 'D':
    case 'R':
    case 'C':
      return code
    default:
      return 'M'
  }
}

function entries(text: string) {
  const rows = fields(text)
  const changes: GitChange[] = []
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!,
      code = row.slice(0, 2),
      path = row.slice(3)
    const conflict = conflicts.get(code)
    if (conflict) changes.push({ path, area: 'unstaged', status: 'M', conflict })
    else if (code === '??') changes.push({ path, area: 'untracked', status: 'U' })
    else {
      const oldPath = /[RC]/.test(code) ? rows[++i] : undefined
      if (code[0] !== ' ')
        changes.push({ path, area: 'staged', status: changeStatus(code[0]!), ...(oldPath ? { oldPath } : {}) })
      if (code[1] !== ' ') changes.push({ path, area: 'unstaged', status: changeStatus(code[1]!) })
    }
  }
  return changes
}

async function counts(git: Repository, files: GitCompareFile[] | GitChange[], refs: string[]) {
  if (!files.length) return
  const rows = fields(await git.text('diff', '--no-ext-diff', '--no-textconv', '--numstat', '-z', '-M', ...refs, '--'))
  const byPath = new Map(files.map((f) => [f.path, f]))
  for (let i = 0; i < rows.length; i++) {
    const [, add, remove, name] = /^(\d+|-)[\t](\d+|-)\t(.*)$/s.exec(rows[i]!) ?? []
    if (name === undefined) throw failed()
    const file = byPath.get(name || rows[(i += 2)]!)
    if (file && add !== '-') {
      file.added = Number(add)
      file.removed = Number(remove)
    }
  }
}

export async function paused(git: Repository, head: string | null) {
  const dir = (await git.text('rev-parse', '--absolute-git-dir')).replace(/\n$/, '')
  for (const [operation, marker] of [
    ['rebase', 'rebase-merge'],
    ['rebase', 'rebase-apply'],
    ['merge', 'MERGE_HEAD'],
    ['cherry-pick', 'CHERRY_PICK_HEAD'],
    ['revert', 'REVERT_HEAD'],
  ] as const) {
    const stat = lstatSync(join(dir, marker), { throwIfNoEntry: false, bigint: true })
    if (stat) {
      const run = createHash('sha256')
        .update([head, marker, stat.ino, stat.birthtimeNs, stat.mtimeNs].join('/'))
        .digest('hex')
      return { operation, run }
    }
  }
  return { operation: 'unknown', run: null }
}

export async function status(git: Repository): Promise<GitStatus> {
  const [raw, head, branch, upstream] = await Promise.all([
    git.text('status', '--porcelain=v1', '-z', '--untracked-files=all', '--renames'),
    git.head(),
    git.optional('symbolic-ref', '--short', '-q', 'HEAD'),
    git.optional('rev-parse', '--symbolic-full-name', '@{upstream}'),
  ])
  const changes = entries(raw)
  const upstreamName = upstream?.trim().replace(/^refs\/(heads|remotes)\//, '')
  const upstreamOid = upstream ? (await git.optional('rev-parse', '--verify', upstream.trim()))?.trim() : undefined
  const [stop, totals] = await Promise.all([
    paused(git, head),
    head && upstreamOid ? git.text('rev-list', '--left-right', '--count', head + '...' + upstreamOid) : '0 0',
    counts(
      git,
      changes.filter((f) => f.area === 'staged'),
      ['--cached'],
    ),
    counts(
      git,
      changes.filter((f) => f.area === 'unstaged'),
      [],
    ),
  ])
  const [ahead, behind] = totals.trim().split(/\s+/).map(Number)
  return {
    head,
    branch: branch?.trim() ?? null,
    changes,
    ...stop,
    ahead: ahead!,
    behind: behind!,
    hasUpstream: !!upstreamName,
    ...(upstreamName ? { upstreamName, upstreamOid } : {}),
  }
}

export async function compare(git: Repository, base: string): Promise<GitCompare> {
  const head = await git.head()
  if (!head) return { state: 'blocked', base, reason: 'unborn-head' }
  const candidates = base.startsWith('refs/')
    ? [base]
    : ['refs/heads/' + base, 'refs/remotes/' + base, 'refs/tags/' + base]
  let tip: string | undefined
  for (const ref of candidates) {
    if (!/^refs\/(heads|remotes|tags)\//.test(ref) || !(await validRef(git, ref))) continue
    tip = (await git.optional('rev-parse', '--verify', '--quiet', ref + '^{commit}'))?.trim()
    if (tip) break
  }
  if (!tip) return { state: 'blocked', base, reason: 'invalid-base' }
  const mergeBase = (await git.optional('merge-base', head, tip))?.trim()
  if (!mergeBase) return { state: 'blocked', base, reason: 'no-merge-base' }
  const rows = fields(
    await git.text('diff', '--no-ext-diff', '--no-textconv', '-M', '--name-status', '-z', mergeBase, head, '--'),
  )
  const files: GitCompareFile[] = []
  for (let i = 0; i < rows.length;) {
    const status = changeStatus(rows[i++]![0]!)
    const oldPath = status === 'R' || status === 'C' ? rows[i++] : undefined
    files.push({ status, path: rows[i++]!, ...(oldPath ? { oldPath } : {}) })
  }
  await counts(git, files, [mergeBase, head])
  return { state: 'ready', base, head, mergeBase, files }
}

export async function validRef(git: Repository, ref: string) {
  return !!(await git.optional('check-ref-format', '--normalize', ref).then((s) => s?.trim() === ref))
}
