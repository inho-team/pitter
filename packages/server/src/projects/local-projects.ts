import { groupOf } from '@pitter/protocol'
import { projectBindings } from './github-account.js'
import { destination, prepareCopies } from './local-project-options.js'
import { checkedFormatter, type Formatter } from './local-formatter.js'
import type { ProjectValues } from '@pitter/protocol'
import { LocalHooks } from './local-hooks.js'
import { execFile } from 'node:child_process'
import { realpath, stat, lstat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, normalize } from 'node:path'
import { promisify } from 'node:util'
import type { BaseRefs, CreatedWorktree, CreateWorktree, TreeRepo } from '@pitter/protocol'
import type { Store } from '../storage/store.js'
import { sha256 } from './git-contents.js'

const exec = promisify(execFile)
const key = 'localProjects.v1'
const unavailable = () => new Error('Choose the project folder again.')
export async function projectGit(cwd: string, ...args: string[]) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name)))
  const result = await exec('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args], {
    cwd,
    env: { ...env, GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: '', GIT_NO_LAZY_FETCH: '1' },
    windowsHide: true,
    timeout: 30000,
    maxBuffer: 8 << 20,
  }).catch(() => {
    throw new Error('Check the project folder and branch and try again.')
  })
  return result.stdout
}

async function canonicalFolder(path: string) {
  if (!isAbsolute(path) || /[\p{Cc}\p{Cf}]/u.test(path)) throw unavailable()
  const root = await realpath(path).catch(() => {
    throw unavailable()
  })
  if (dirname(root) === root || /[\p{Cc}\p{Cf}]/u.test(root)) throw unavailable()
  const s = await stat(root, { bigint: true })
  if (!s.isDirectory()) throw unavailable()
  return { path: root, folder: s.dev + ':' + s.ino }
}

export async function canonicalProject(path: string) {
  return (await canonicalFolder(path)).path
}

type Group = { id: string; name: string; parentId?: string }
type Presentation = { hidden?: boolean; groupId?: string | null }
const groupKey = 'localProjectGroups'
const presentationKey = (id: string) => 'localProjectPresentation.' + id
type Root = {
  parentId?: string
  path: string
  folder: string
  identity: string
  common?: string
  created?: CreateWorktree
  initialHead?: string | undefined
  lastActive?: number | undefined
  pinned?: boolean
}
type Project = {
  id: string
  name: string
  path: string
  hidden: boolean
  groupId?: string
  groupName?: string
  folderOnly?: true
  setupPolicy?: 'ask'
  worktreeBaseRef?: string
}
type Checkout = {
  id: string
  repoId: string
  path: string
  branch: string
  baseRef?: string
  displayName: string
  parentId?: string
  pinned?: true
  isMain: boolean
  locked: boolean
  head: string
  created?: CreateWorktree
  initialHead?: string | undefined
  lastActive?: number | undefined
}
const projectId = (root: Root) => sha256(JSON.stringify([root.common ?? root.path, root.identity]))
const treeId = (root: Root) => projectId(root) + '::' + sha256(JSON.stringify([root.path, root.folder]))
export const identity = async (path: string) => {
  const s = await stat(path, { bigint: true })
  return s.dev + ':' + s.ino
}

async function inspect(path: string): Promise<Root> {
  const canonical = await canonicalFolder(path)
  if (canonical.path !== path) throw unavailable()
  const { folder } = canonical
  const marker = await lstat(join(path, '.git')).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== 'ENOENT') throw unavailable()
  })
  if (!marker) return { path, folder, identity: folder }
  if (marker.isSymbolicLink()) throw unavailable()
  const [top, dir] = (
    await projectGit(path, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir')
  ).split(/\r?\n/)
  if (!top || !dir || (await realpath(top)) !== path) throw unavailable()
  const common = await realpath(dir)
  return { path, folder, common, identity: await identity(common) }
}

async function discover(root: Root): Promise<Checkout> {
  const { path, common } = root
  const same = await inspect(path)
  if (root.folder !== same.folder || common !== same.common || same.identity !== root.identity) throw unavailable()
  const base = {
    ...(root.parentId ? { parentId: root.parentId } : {}),
    id: treeId(root),
    repoId: projectId(root),
    path,
    ...(root.pinned ? { pinned: true as const } : {}),
  }
  if (!common) return { ...base, branch: '', displayName: basename(path), isMain: true, locked: false, head: '' }
  const entries = (await projectGit(path, 'worktree', 'list', '--porcelain', '-z')).split('\0\0')
  const index = entries.findIndex((entry) => {
    const first = entry.split('\0', 1)[0]
    return first?.startsWith('worktree ') && normalize(first.slice(9)) === path
  })
  const fields = entries[index]?.split('\0')
  if (!fields || fields.some((f) => f.startsWith('prunable'))) throw unavailable()
  const branch = fields.find((f) => f.startsWith('branch refs/heads/'))?.slice(18) ?? ''
  const head = fields.find((f) => f.startsWith('HEAD '))?.slice(5) ?? ''
  return {
    ...base,
    isMain: index === 0,
    branch,
    displayName: branch || basename(path),
    head,
    locked: fields.some((f) => f === 'locked' || f.startsWith('locked ')),
    ...(root.created
      ? {
          created: root.created,
          baseRef: root.created.baseBranch,
          initialHead: root.initialHead,
          lastActive: root.lastActive,
        }
      : {}),
  }
}

export class MissingCreation extends Error {}

export class LocalProjects {
  readonly hooks: LocalHooks
  constructor(
    private store: Pick<Store, 'getSetting' | 'setSetting'>,
    private changed: () => void,
    private hiddenChanged?: () => void,
  ) {
    this.hooks = new LocalHooks(store, (id) => this.roots().some((r) => r.common && projectId(r) === id))
  }
  private roots() {
    return this.store.getSetting<Root[]>(key, [])
  }
  private save(roots: Root[]) {
    this.store.setSetting(key, roots)
    this.changed()
  }
  unregister(id: string) {
    const roots = this.roots()
    const matches = roots.filter((root) => projectId(root) === id)
    if (!matches.length || matches.some((root) => this.cleaning.has(treeId(root))) || this.creating.size)
      throw unavailable()
    this.save(roots.filter((root) => projectId(root) !== id))
  }
  async register(folder: string, expectedFolder?: string) {
    const path = await canonicalProject(folder)
    const root = await inspect(path)
    if (expectedFolder && (root.folder !== expectedFolder || path !== folder)) throw unavailable()
    await discover(root)
    const roots = this.roots()
    if (!roots.some((r) => treeId(r) === treeId(root))) this.save([...roots.filter((r) => r.path !== path), root])
    return { id: projectId(root), path, worktree: treeId(root) }
  }
  usageProject(id: string) {
    const roots = this.roots()
    const root = roots.find((r) => treeId(r) === id)
    if (!root) return
    const repo = projectId(root)
    return { id: repo, name: basename(roots.find((r) => projectId(r) === repo)!.path) }
  }
  async checkout(id: string) {
    const root = this.roots().find((r) => treeId(r) === id)
    if (!root) throw unavailable()
    return discover(root)
  }
  async root(id: string, git = false) {
    const root = this.roots().find((r) => treeId(r) === id)
    if (!root || (git && !root.common)) throw unavailable()
    if (git) await discover(root)
    else {
      const { path, folder } = await canonicalFolder(root.path)
      if (path !== root.path || folder !== root.folder) throw unavailable()
      if ((root.common ? await identity(root.common) : folder) !== root.identity) throw unavailable()
    }
    if (root.created) {
      if (this.cleaning.has(id)) throw unavailable()
      this.touch(id)
    }
    return root.path
  }
  private touch(id: string) {
    const roots = this.roots()
    const root = roots.find((r) => treeId(r) === id)
    if (!root?.created) throw unavailable()
    if (root.lastActive && Date.now() - root.lastActive < 60000) return
    root.lastActive = Date.now()
    this.store.setSetting(key, roots)
  }
  private cleaning = new Set<string>()
  reserveCleanup(id: string) {
    if (this.cleaning.has(id)) return
    this.cleaning.add(id)
    return () => this.cleaning.delete(id)
  }
  eligible(id: string, lastActive: number) {
    const r = this.roots().find((r) => treeId(r) === id)
    return (
      !!r?.created &&
      !this.presentation(projectId(r)).hidden &&
      !this.creating.has(r.created.requestId) &&
      !r.pinned &&
      r.lastActive === lastActive
    )
  }
  preferences(id: string) {
    return this.store.getSetting<Partial<ProjectValues>>('localProject.' + id, {})
  }
  account(id: string) {
    const root = this.roots().find((r) => treeId(r) === id)
    if (!root) throw unavailable()
    return projectBindings(this.store, projectId(root)).ghAccount
  }
  private presentation(id: string) {
    return this.store.getSetting<Presentation>(presentationKey(id), {})
  }
  private updatePresentation(id: string, fields: Presentation) {
    if (!this.roots().some((r) => projectId(r) === id)) throw unavailable()
    this.store.setSetting(presentationKey(id), { ...this.presentation(id), ...fields })
    this.changed()
  }
  setHidden(id: string, hidden: boolean) {
    if (!!this.presentation(id).hidden === hidden) return
    this.updatePresentation(id, { hidden })
    this.hiddenChanged?.()
  }
  isHidden(worktree: string) {
    const root = this.roots().find((r) => treeId(r) === worktree)
    return !!root && !!this.presentation(projectId(root)).hidden
  }
  setGroup(id: string, groupId: string | null) {
    this.updatePresentation(id, { groupId })
  }
  setGroups(groups: readonly Group[]) {
    const parents = new Map(groups.map((g) => [g.id, g.parentId]))
    if (parents.size !== groups.length) throw unavailable()
    for (const group of groups) {
      if (!group.id.trim() || !group.name.trim()) throw unavailable()
      const seen = new Set<string>()
      for (let at: string | undefined = group.id; at; at = parents.get(at)) {
        if (seen.has(at)) throw unavailable()
        seen.add(at)
      }
    }
    this.store.setSetting(groupKey, groups)
    this.changed()
  }
  setParent(id: string, parentId: string | null) {
    const roots = this.roots()
    const byId = new Map(roots.map((r) => [treeId(r), r]))
    const root = byId.get(id)
    if (!root) throw unavailable()
    const seen = new Set([id])
    for (let at: string | null | undefined = parentId; at !== null && at !== undefined; at = byId.get(at)?.parentId) {
      if (!byId.has(at) || seen.has(at)) throw unavailable()
      seen.add(at)
    }
    if (parentId) root.parentId = parentId
    else delete root.parentId
    this.save(roots)
  }
  async formatter(id: string) {
    const { repoId } = await this.checkout(id)
    return checkedFormatter(
      this.preferences(repoId).editorFormatter,
      this.store.getSetting<Formatter | null>('localFormatter.' + repoId, null),
    )
  }
  async list() {
    const repos = new Map<string, Project>()
    const worktrees: Checkout[] = []
    const roots = this.roots()
    const groups = this.store.getSetting<Group[]>(groupKey, [])
    for (const root of roots) {
      const tree = await discover(root).catch(() => undefined)
      if (!tree) continue
      worktrees.push(tree)
      const { hidden, groupId } = this.presentation(tree.repoId)
      const { group } = groupOf(groups, groupId ?? undefined)
      if (!repos.has(tree.repoId) || tree.isMain)
        repos.set(tree.repoId, {
          id: tree.repoId,
          path: root.path,
          name: this.preferences(tree.repoId).displayName ?? basename(root.path),
          hidden: !!hidden,
          ...(group ? { groupId: group.id, groupName: group.name } : {}),
          ...(root.common ? { setupPolicy: 'ask' as const } : { folderOnly: true as const }),
          ...(tree.isMain && tree.branch
            ? { worktreeBaseRef: this.preferences(tree.repoId).worktreeBaseRef || tree.branch }
            : {}),
        })
    }
    return { repos: [...repos.values()], worktrees, truncated: worktrees.length !== roots.length }
  }
  async tree(): Promise<TreeRepo[]> {
    const { repos, worktrees } = await this.list()
    const visible = new Set(repos.filter((r) => !r.hidden).map((r) => r.id))
    const parents = new Set(worktrees.filter((w) => visible.has(w.repoId)).map((w) => w.id))
    return repos
      .filter((r) => !r.hidden)
      .map(({ id, name, folderOnly, groupId, groupName }) => ({
        ...(groupId && groupName ? { group: { id: groupId, name: groupName } } : {}),
        id,
        name,
        repoIcon: this.preferences(id).repoIcon ?? undefined,
        badgeColor: this.preferences(id).badgeColor,
        ...(folderOnly ? { folderOnly } : {}),
        worktrees: worktrees
          .filter((w) => w.repoId === id)
          .map((w) => ({
            id: w.id,
            rootPath: w.path,
            ...(w.parentId && parents.has(w.parentId) ? { parentId: w.parentId } : {}),
            isMain: w.isMain,
            branch: w.branch,
            displayName: w.displayName ?? name,
            terminals: [],
            ...(w.pinned ? { pinned: w.pinned } : {}),
            ...(process.platform === 'win32' ? { windowsPath: true as const } : {}),
          })),
      }))
  }
  async repository(id: string) {
    const repo = (await this.list()).repos.find((r) => r.id === id)
    if (!repo || repo.hidden || repo.folderOnly) throw unavailable()
    return repo
  }
  async refs(id: string, query: string): Promise<BaseRefs> {
    const repo = await this.repository(id)
    const refs = (
      await projectGit(repo.path, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/', 'refs/remotes/')
    )
      .split(/\r?\n/)
      .filter((r) => r && r.includes(query))
    return { defaultRef: repo.worktreeBaseRef ?? null, refs, setupPolicy: 'ask' }
  }
  pin(id: string, pinned: boolean) {
    this.save(this.roots().map((r) => (treeId(r) === id ? { ...r, pinned } : r)))
  }
  forget(id: string) {
    const roots = this.roots().filter((r) => treeId(r) !== id)
    for (const root of roots) if (root.parentId === id) delete root.parentId
    this.save(roots)
  }

  private creating = new Set<string>()
  async create(input: CreateWorktree, setup?: (path: string) => Promise<void>): Promise<CreatedWorktree> {
    const { requestId, repoId, name, baseBranch } = input
    if (!/^[0-9a-f-]{36}$/i.test(requestId) || this.creating.has(requestId)) throw unavailable()
    this.creating.add(requestId)
    try {
      const saved = this.roots().find((r) => r.created?.requestId === requestId)
      if (saved) {
        const w = await discover(saved)
        if (w.repoId !== repoId || w.branch !== name || w.baseRef !== baseBranch) throw unavailable()
        return { worktreeId: w.id, branch: name, baseChanged: false, setupSkipped: true }
      }
      if (input.replay)
        throw new MissingCreation('The branch could not be found. Check your project before trying again.')
      if (name.startsWith('-') || baseBranch.startsWith('-')) throw unavailable()
      const repo = await this.repository(repoId)
      const git = (...args: string[]) => projectGit(repo.path, ...args)
      await git('check-ref-format', 'refs/heads/' + name)
      const branches = await this.refs(repoId, '')
      if (!branches.refs.includes(baseBranch)) throw unavailable()
      const commit = (await git('rev-parse', '--verify', '--end-of-options', baseBranch + '^{commit}')).trim()
      const options = () => destination(this.store, repo, this.preferences(repoId))
      const { directory, paths } = options()
      const path = join(directory, 'pitter-' + requestId)
      if (
        await lstat(path).catch((e: NodeJS.ErrnoException) => {
          if (e.code !== 'ENOENT') throw unavailable()
        })
      )
        throw unavailable()
      if (paths.length && (await git('--literal-pathspecs', 'ls-tree', '-z', commit, '--', ...paths)))
        throw unavailable()
      const checkOptions = () => {
        const current = options()
        if (current.directory !== directory || JSON.stringify(current.paths) !== JSON.stringify(paths))
          throw unavailable()
      }
      checkOptions()
      const copy = prepareCopies(repo.path, paths)
      await git('worktree', 'add', '-b', name, '--', path, commit)
      const root = { ...(await inspect(path)), created: input, initialHead: commit, lastActive: Date.now() }
      const tree = await discover(root)
      if (tree.repoId !== repoId || tree.branch !== name || tree.head !== commit) throw unavailable()
      this.save([...this.roots(), root])
      checkOptions()
      copy(path)
      await setup?.(path)
      return { worktreeId: tree.id, branch: name, baseChanged: false, setupSkipped: !setup }
    } finally {
      this.creating.delete(requestId)
    }
  }
}
