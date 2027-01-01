import { existsSync } from '../diagnostics/sync-fs.js'
import type { ConflictFix, GitAction, GitActionResult } from '@pitter/protocol'
import { Repository, pushAfterCommitFailed, failed, commitId, lines } from './local-git-command.js'
import { paused, status, validRef } from './local-git-status.js'

export async function resolveConflict(git: Repository, path: string, fix: ConflictFix) {
  git.file(path)
  const current = await status(git)
  const entry = current.changes.find((c) => c.path === path)
  if (!entry?.conflict?.includes(fix)) throw failed()
  if (fix === 'delete') await git.text('rm', '--', path)
  else {
    const bytes = await git.working(path)
    if (
      !existsSync(git.file(path)) ||
      typeof bytes === 'symbol' ||
      !lines(await git.text('ls-files', '--unmerged', '--', path)).length
    )
      throw failed()
    await git.text('add', '--', path)
  }
}

async function stage(git: Repository, paths: string[], undo: boolean) {
  if (!paths.length) throw failed()
  const changes = (await status(git)).changes
  const selected = new Set<string>()
  for (const path of paths) {
    git.file(path)
    const match = changes.find((c) => c.path === path && !c.conflict && (!undo || c.area === 'staged'))
    if (!match) throw failed()
    selected.add(path)
    if (undo && match.oldPath) {
      git.file(match.oldPath)
      selected.add(match.oldPath)
    }
  }
  await git.text(...(undo ? ['reset', '-q'] : ['add']), '--', ...selected)
}

async function switchBranch(git: Repository, name: string, kind: 'new' | 'local' | 'remote', start?: string) {
  const remote = kind === 'remote'
  const ref = (remote ? 'refs/remotes/' : 'refs/heads/') + name
  if (name === '@' || name.startsWith('-') || name === 'HEAD' || !(await validRef(git, ref))) throw failed()
  if (kind !== 'new') await git.text('show-ref', '--verify', '--quiet', ref)
  const args = ['switch', '--no-overwrite-ignore', '--no-guess']
  if (remote) args.push('--track', ref)
  else if (kind === 'local') args.push(name)
  else {
    args.push('-c', name)
    if (start) args.push(commitId(start))
  }
  await git.text(...args)
}

async function sync(git: Repository, op: 'fetch' | 'pull' | 'push') {
  if (op === 'fetch') {
    await git.run(['fetch', '--no-prune', '--no-recurse-submodules'], { network: true })
    return
  }
  const branch = (await git.text('symbolic-ref', '--short', 'HEAD')).trim()
  const remote = (await git.optional('config', '--get', 'branch.' + branch + '.remote'))?.trim() ?? 'origin'
  const ref = 'refs/heads/' + branch
  const tracking = (await git.optional('config', '--get', 'branch.' + branch + '.merge'))?.trim()
  if (!/^[a-zA-Z0-9_][\w.-]*$/.test(remote) || !lines(await git.text('remote')).includes(remote)) throw failed()
  if (op === 'push') {
    if (tracking && tracking !== ref) throw failed()
    await git.run(['push', '--no-follow-tags', '--no-recurse-submodules', '--set-upstream', remote, ref + ':' + ref], {
      network: true,
    })
  } else {
    if (!tracking?.startsWith('refs/heads/') || !(await validRef(git, tracking))) throw failed()
    await git.run(['pull', '--ff-only', '--no-rebase', '--no-autostash', '--no-recurse-submodules', remote, tracking], {
      network: true,
    })
  }
}

async function sequence(git: Repository, args: string[]): Promise<GitActionResult> {
  try {
    await git.text(...args)
    return { ok: true }
  } catch (error) {
    const now = await status(git)
    if (now.operation === 'unknown') throw error
    if (now.changes.some((c) => c.conflict)) return { ok: true, note: 'conflicted' }
    if (now.changes.length === 0) return { ok: true, note: now.operation === 'rebase' ? 'rebase-empty' : 'empty' }
    return { ok: true, note: 'stopped' }
  }
}

async function startSequence(
  git: Repository,
  a: Extract<GitAction, { op: 'rebaseOnto' | 'cherryPick' | 'revert' }>,
): Promise<GitActionResult> {
  const current = await status(git)
  if (current.operation !== 'unknown' || current.changes.length) throw failed()
  if (a.op === 'rebaseOnto') {
    const ref = 'refs/remotes/' + a.base
    if (!current.branch || !(await validRef(git, ref))) throw failed()
    await git.text('show-ref', '--verify', '--quiet', ref)
    return sequence(git, ['rebase', '--no-autostash', '--no-update-refs', ref])
  }
  return sequence(git, [a.op === 'revert' ? 'revert' : 'cherry-pick', '--no-edit', commitId(a.commitId)])
}

async function resumeSequence(
  git: Repository,
  a: Extract<GitAction, { op: 'continue' | 'abort' }>,
): Promise<GitActionResult> {
  const head = await git.head()
  const current = await paused(git, head)
  if (!a.run || a.run !== current.run || current.operation !== a.operation || (a.op === 'continue' && head !== a.head))
    return { ok: true, note: 'stale' }
  if (a.op === 'continue') return sequence(git, [a.operation, '--continue'])
  await git.text(a.operation, '--abort')
  return { ok: true }
}

export async function act(git: Repository, a: GitAction): Promise<GitActionResult> {
  switch (a.op) {
    case 'stage':
    case 'unstage':
      await stage(git, a.paths, a.op === 'unstage')
      break
    case 'commit':
      if (!a.message.trim()) throw failed()
      await git.run(['commit', '-F', '-'], { input: a.message })
      if (a.push) {
        try {
          await sync(git, 'push')
        } catch (error) {
          throw pushAfterCommitFailed(error)
        }
      }
      break
    case 'fetch':
    case 'push':
    case 'pull':
      await sync(git, a.op)
      break
    case 'switch':
      await switchBranch(git, a.name, a.kind)
      break
    case 'createBranch':
      await switchBranch(git, a.name, 'new', a.startPoint)
      break
    case 'checkout':
      await git.text('switch', '--no-overwrite-ignore', '--detach', commitId(a.commitId))
      break
    case 'cherryPick':
    case 'revert':
    case 'rebaseOnto':
      return startSequence(git, a)
    case 'continue':
    case 'abort':
      return resumeSequence(git, a)
  }
  return { ok: true }
}
