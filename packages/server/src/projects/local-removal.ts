import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { type RemovalCheck, type TidyCandidate } from '@pitter/protocol'
import { windowsInUse } from './windows-occupancy.js'
import { Repository } from './local-git-command.js'
import { paused } from './local-git-status.js'
import { sha256 } from './git-contents.js'
import { projectGit, type LocalProjects } from './local-projects.js'

export async function inUse(path: string) {
  if (process.platform === 'win32') return windowsInUse(path)
  try {
    await promisify(execFile)('lsof', ['-nP', '-t', '+D', path], { timeout: 10000 })
    return true
  } catch (e) {
    const result = e as { code?: number; stderr?: string; stdout?: string }
    return result.code !== 1 || result.stderr !== '' || result.stdout !== ''
  }
}

async function unchecked(path: string, head: string) {
  // Git status can omit local edits behind skip-worktree and assume-unchanged bits.
  const tracked = await projectGit(path, 'ls-files', '-v', '-z')
  if (tracked.split('\0').some((entry) => entry && !entry.startsWith('H '))) return true
  return (await paused(await Repository.at(path), head)).run !== null
}

export function localStatus(path: string) {
  return projectGit(
    path,
    'status',
    '--porcelain=v1',
    '-z',
    '--ignored',
    '--untracked-files=all',
    '--ignore-submodules=none',
  )
}

export async function localCheck(projects: LocalProjects, id: string, active: boolean, terminals = 0) {
  const tree = await projects.checkout(id)
  const status = await localStatus(tree.path)
  const files = status.split('\0').filter(Boolean)
  const ignored = files.filter((f) => f.startsWith('!! ')).map((f) => f.slice(3))
  const blocked = active || terminals > 0 || (!status && (await unchecked(tree.path, tree.head)))
  const occupied = !blocked && !status && (await inUse(tree.path))
  const busy = blocked || occupied
  const check: RemovalCheck = {
    name: tree.displayName ?? tree.branch,
    branch: tree.branch || null,
    changes: files.length - ignored.length,
    unpushed: null,
    localOnly: { count: ignored.length, samples: ignored.slice(0, 5), complete: true },
    complete:
      !!tree.created &&
      !tree.pinned &&
      !tree.locked &&
      !tree.isMain &&
      !!tree.head &&
      tree.created.name === tree.branch &&
      !busy,
    sessions: active ? 1 : 0,
    terminals,
    token: sha256(JSON.stringify([tree, status, busy, terminals])),
  }
  return { check, tree, occupied, safe: check.complete && !status }
}

export async function isMerged(path: string, head: string, base: string) {
  return projectGit(path, 'merge-base', '--is-ancestor', head, 'refs/heads/' + base).then(
    () => true,
    () => false,
  )
}

export async function mergedLocal(projects: LocalProjects) {
  const { repos, worktrees } = await projects.list()
  const result: TidyCandidate[] = []
  for (const w of worktrees) {
    const repo = repos.find((r) => r.id === w.repoId)
    if (!repo || repo.hidden || !w.created || w.isMain || w.locked || w.pinned || !w.branch) continue
    if ((await isMerged(w.path, w.head, w.created.baseBranch)) && (await localCheck(projects, w.id, false)).safe)
      result.push({ worktreeId: w.id, repo: repo.name, name: w.displayName ?? w.branch, branch: w.branch })
  }
  return result
}
