import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { sweep, keep } from '../src/app/cli-sweep.js'
import { WorktreeService } from '../src/git/worktree-service.js'
import { projectGit } from '../src/projects/local-projects.js'
import { WorktreeLease } from '../src/storage/team-worktrees.js'
import { TeamRuns } from '../src/tasks/team-runs.js'
import { agent, rig } from './cli-fixture.js'

const timeout = 90_000

async function fixture() {
  const agents: ReturnType<typeof agent>[] = []
  const { dir, store, hosts, projects, ids } = await rig([{ name: 'mac', local: true, agents }])
  const host = ids[0]!
  const project = projects[0]!
  const cwd = join(dir, 'repo')
  mkdirSync(cwd)
  const commit = (path: string) =>
    projectGit(
      path,
      '-c',
      'user.name=Test',
      '-c',
      'user.email=me@example.com',
      '-c',
      'commit.gpgSign=false',
      'commit',
      '--allow-empty',
      '-m',
      'test',
    )
  await projectGit(cwd, 'init', '-b', 'main')
  writeFileSync(join(cwd, '.gitignore'), 'private\n')
  await projectGit(cwd, 'add', '.')
  await commit(cwd)
  const { id: repoId } = await project.register(cwd)
  const { worktreeId: worktree } = await project.create({
    repoId,
    name: 'fix',
    baseBranch: 'main',
    requestId: randomUUID(),
  })
  const tree = await project.checkout(worktree)
  hosts.worktrees = () => project.list()
  const service = new WorktreeService(hosts, { dropWorktree: () => {} }, undefined, store)
  const q = { host, cwd, repos: [], days: 0, apply: false, only: { id: worktree, head: tree.head } }
  const run = async (approve: () => Promise<boolean> = async () => true) =>
    (await sweep(hosts, service, q, approve)).rows[0]
  return { tree, host, worktree, service, store, q, run, agents, project, commit }
}

test(
  'a preview leaves the checkout intact',
  async () => {
    const { run, tree } = await fixture()
    expect(await run()).toMatchObject({ action: 'SWEEP' })
    expect(existsSync(tree.path)).toBe(true)
  },
  timeout,
)

test(
  'declining a sweep leaves the checkout intact',
  async () => {
    const { q, run, tree } = await fixture()
    q.apply = true
    expect(await run(async () => false)).toMatchObject({ action: 'KEEP', reason: 'approval required' })
    expect(existsSync(tree.path)).toBe(true)
  },
  timeout,
)

test(
  'an approved sweep removes the checkout and keeps the branch',
  async () => {
    const { q, run, tree } = await fixture()
    q.apply = true
    expect(await run()).toMatchObject({ action: 'SWEEP', reason: 'removed', result: { branch: 'kept' } })
    expect(existsSync(tree.path)).toBe(false)
    expect((await projectGit(q.cwd, 'rev-parse', 'refs/heads/fix')).trim()).toBe(tree.head)
  },
  timeout,
)

test(
  'keeps active, current, recent, dirty and ignored checkouts',
  async () => {
    const { q, run, tree, agents } = await fixture()
    q.apply = true
    agents.push(agent({ worktreeId: tree.id }))
    expect(await run()).toMatchObject({ action: 'KEEP' })
    agents.length = 0
    const main = q.cwd
    q.cwd = tree.path
    expect(await run()).toMatchObject({ action: 'KEEP', reason: 'current worktree' })
    q.cwd = main
    q.days = 7
    expect(await run()).toMatchObject({ action: 'KEEP', reason: 'recent activity' })
    q.days = 0
    writeFileSync(join(tree.path, 'private'), 'private')
    expect(await run()).toMatchObject({ action: 'KEEP' })
    writeFileSync(join(tree.path, 'dirty'), 'dirty')
    expect(await run()).toMatchObject({ action: 'KEEP' })
    expect(existsSync(tree.path)).toBe(true)
  },
  timeout,
)

test(
  'requires a known creation, age, unlocked branch, and merge evidence',
  async () => {
    const { tree } = await fixture()
    const { created: _created, ...external } = tree
    const merged = [{ worktreeId: tree.id, repo: 'repo', branch: tree.branch, name: tree.branch }]
    expect(keep(external, merged, 0)).toMatch(/owner/)
    expect(keep({ ...tree, lastActive: undefined }, merged, 7)).toMatch(/age/)
    expect(keep({ ...tree, locked: true }, merged, 0)).toMatch(/locked/)
    expect(keep({ ...tree, branch: '' }, merged, 0)).toMatch(/merged/)
    expect(keep(tree, [], 0)).toMatch(/merged/)
  },
  timeout,
)

test.each(['pin', 'busy', 'head'])(
  'rechecks %s after approval',
  async (change) => {
    const { tree, q, run, project, agents, commit } = await fixture()
    q.apply = true
    let asked = false
    const row = await run(async () => {
      asked = true
      if (change === 'pin') project.pin(tree.id, true)
      if (change === 'busy') agents.push(agent({ worktreeId: tree.id }))
      if (change === 'head') await commit(tree.path)
      return true
    })
    expect(asked).toBe(true)
    expect(row?.action).toBe('KEEP')
    expect(existsSync(tree.path)).toBe(true)
  },
  timeout,
)

test(
  'an idle team member keeps its worktree until shutdown is confirmed, even against force',
  async () => {
    const { service, store, tree, q, run, host, worktree } = await fixture()
    let confirmed = false
    const runs = new TeamRuns(store, async () => {
      if (!confirmed) throw new Error('Still running')
    })
    const { token } = await service.checkRemoval(host, worktree)
    const { id } = runs.start(host, 'lead', [{ id: 'a', session: 'member', worktree, isolated: true }], {})
    const force = () => service.remove(host, { worktree, token, deleteBranch: true, force: true, merged: true })
    await expect(force()).rejects.toThrow(/team run/i)
    expect(await service.merged(host)).toEqual([])
    await expect(runs.stop(host, 'lead', id)).rejects.toThrow()
    q.apply = true
    expect(await run()).toMatchObject({ action: 'KEEP' })
    await expect(force()).rejects.toThrow(/team run/i)
    expect(existsSync(tree.path)).toBe(true)
    confirmed = true
    await runs.stop(host, 'lead', id)
    await expect(force()).rejects.toThrow(/sweep or tidy/)
    await expect(service.remove(host, { worktree, token, deleteBranch: true, force: false })).rejects.toThrow(
      /sweep or tidy/,
    )
    expect(existsSync(tree.path)).toBe(true)
    expect(await run()).toMatchObject({ action: 'SWEEP', reason: 'removed' })
  },
  timeout,
)

test(
  'tidy rechecks isolated worktrees and releases the id for reuse only after removal',
  async () => {
    const { service, store, tree, host, worktree, commit } = await fixture()
    const runs = new TeamRuns(store, async () => {})
    const { id } = runs.start(host, 'lead', [{ id: 'a', session: 'member', worktree, isolated: true }], {})
    await runs.stop(host, 'lead', id)
    const { token } = await service.checkRemoval(host, worktree)
    const request = { worktree, token, deleteBranch: true, force: false }
    await commit(tree.path)
    await expect(service.remove(host, { ...request, merged: true })).rejects.toThrow(/changed/)
    await expect(service.remove(host, request)).rejects.toThrow(/sweep or tidy/)
    expect(existsSync(tree.path)).toBe(true)
    await projectGit(tree.path, 'reset', '--hard', tree.head)
    const lease = new WorktreeLease(store, { hostId: host, worktreeId: worktree })
    await expect(service.remove(host, { ...request, merged: true })).rejects.toThrow(/team run/i)
    expect(existsSync(tree.path)).toBe(true)
    lease.release()
    await expect(service.remove(host, request)).rejects.toThrow(/sweep or tidy/)
    await expect(service.remove(host, { ...request, merged: true })).resolves.toMatchObject({ state: 'removed' })
    expect(existsSync(tree.path)).toBe(false)
  },
  timeout,
)

test(
  'a worktree being removed cannot join a team and a refused removal releases it',
  async () => {
    const { service, store, host, worktree } = await fixture()
    const runs = new TeamRuns(store, async () => {})
    const start = () => runs.start(host, 'lead', [{ id: 'a', session: 'member', worktree }], {})
    const removal = service.remove(host, { worktree, token: 'outdated', deleteBranch: false, force: false })
    const refused = expect(removal).rejects.toThrow(/changed/)
    expect(start).toThrow(/removal/i)
    await refused
    expect(start().status).toBe('running')
  },
  timeout,
)
