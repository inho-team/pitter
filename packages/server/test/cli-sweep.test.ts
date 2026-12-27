import { WorktreeLease } from '../src/storage/team-worktrees.js'
import { tempStore } from './temp-store.js'
import { TeamRuns } from '../src/tasks/team-runs.js'
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import type { GitStatus } from '@pitter/protocol'
import { sweep } from '../src/app/cli-sweep.js'
import type { HostsService } from '../src/hosts/hosts-service.js'
import { branchRecorder } from '../src/git/removed-branches.js'
import { WorktreeService } from '../src/git/worktree-service.js'
import { fakeOrca } from './fake-orca.js'

function fixture() {
  const cwd = mkdtempSync(join(tmpdir(), 'sweep-'))
  const path = join(cwd, 'child')
  mkdirSync(path)
  const log = join(cwd, 'removed-branches.jsonl')
  const wt = { id: 'w', repoId: 'repo', path, branch: 'fix', displayName: 'fix', isMain: false, terminals: [] }
  const item = {
    id: 'w',
    path,
    branch: 'refs/heads/fix',
    isMainWorktree: false,
    ownership: 'orca-managed',
    isPinned: false,
    locked: false,
    head: 'a'.repeat(40),
    createdAt: 1,
  }
  const status: GitStatus = {
    head: 'a'.repeat(40),
    branch: 'fix',
    operation: 'unknown',
    ahead: 0,
    behind: 0,
    hasUpstream: true,
    changes: [],
  }
  const state = { busy: false, merged: true, truncated: false, localOnly: false }
  const hosts = {
    connection: () => ({}),
    summaries: () => [{ id: 'h', isLocal: true }],
    emit: () => true,
    worktrees: async () => ({ repos: [{ id: 'repo', path: cwd }], worktrees: [wt], truncated: false }),
    tree: async () => [{ id: 'repo', worktrees: [wt] }],
    openAgents: async () => ({
      truncated: state.truncated,
      agents: state.busy ? [{ kind: 'chat', worktreeId: 'w', sessionId: 's', status: 'working' }] : [],
    }),
  } as unknown as HostsService
  const fake = fakeOrca({
    mergedWorktrees: async () => (state.merged ? [{ worktreeId: 'w', repo: 'repo', name: 'fix', branch: 'fix' }] : []),
    atRiskFiles: async () => ({ count: state.localOnly ? 1 : 0, complete: true, samples: [], paths: [] }),
  })
  fake.deps.git.status = async () => status
  const store = tempStore()
  const service = new WorktreeService(
    hosts,
    fake.deps,
    { close: async () => {} },
    { dropWorktree: () => {} },
    branchRecorder(cwd),
    store,
  )
  const q = { host: 'h', cwd, repos: [], days: 0, apply: false }
  const scan = async () => [item]
  const run = async (read = scan, approved = true) =>
    (await sweep(hosts, service, q, read, async () => approved)).rows[0]
  const removed = () => fake.agentCalls.filter((c) => c.method === 'removeWorktree')
  return { q, item, status, state, run, removed, log, wt, service, store }
}

test('preview is read only and apply records the commit and uses no force', async () => {
  const f = fixture()
  expect(await f.run()).toMatchObject({ action: 'SWEEP' })
  expect(f.removed()).toEqual([])
  expect(existsSync(f.log)).toBe(false)
  f.q.apply = true
  expect(await f.run(undefined, false)).toMatchObject({ action: 'KEEP', reason: 'approval required' })
  expect(f.removed()).toEqual([])
  expect(await f.run()).toMatchObject({ action: 'SWEEP', reason: 'removed' })
  expect(f.removed()).toMatchObject([{ args: [{ worktreeId: 'w', deleteBranch: true, force: false }] }])
  expect(JSON.parse(readFileSync(f.log, 'utf8'))).toMatchObject({ head: f.status.head, branch: 'fix', hostId: 'h' })
})
test.each([
  'active',
  'truncated',
  'dirty',
  'detached',
  'pin',
  'locked',
  'external',
  'current',
  'unmerged',
  'new',
  'local-only',
  'incomplete',
])('keeps %s even on apply', async (condition) => {
  const f = fixture()
  f.q.apply = true
  switch (condition) {
    case 'active':
      f.state.busy = true
      break
    case 'truncated':
      f.state.truncated = true
      break
    case 'dirty':
      f.status.changes = [{ path: 'a', status: 'M', area: 'staged' }]
      break
    case 'detached':
      f.status.branch = null
      break
    case 'locked':
      f.item.locked = true
      break
    case 'pin':
      f.item.isPinned = true
      break
    case 'external':
      f.item.ownership = 'external'
      break
    case 'current':
      f.q.cwd = f.item.path
      break
    case 'unmerged':
      f.state.merged = false
      break
    case 'new':
      f.q.days = 7
      f.item.createdAt = Date.now()
      break
    case 'local-only':
      f.state.localOnly = true
      break
    case 'incomplete':
      f.status.incomplete = true
      break
  }
  expect(await f.run()).toMatchObject({ action: 'KEEP' })
  expect(f.removed()).toEqual([])
  expect(existsSync(f.log)).toBe(false)
})
test.each(['pin', 'busy', 'head'])('rechecks %s during apply', async (change) => {
  const f = fixture()
  f.q.apply = true
  let calls = 0
  const r = await f.run(async () => {
    if (++calls === 2) {
      if (change === 'pin') f.item.isPinned = true
      if (change === 'busy') f.state.busy = true
      if (change === 'head') f.status.head = 'b'.repeat(40)
    }
    return [f.item]
  })
  expect(r?.action).not.toBe('SWEEP')
  expect(f.removed()).toEqual([])
  expect(existsSync(f.log)).toBe(false)
})
test('missing path is reported without deleting anything', async () => {
  const f = fixture()
  f.q.apply = true
  f.wt.path += '/missing'
  expect(await f.run()).toMatchObject({ action: 'PRUNE' })
  expect(f.removed()).toEqual([])
})

test('an idle team member keeps its worktree until shutdown is confirmed, even against force', async () => {
  const { service, store, removed, q, run } = fixture()
  let confirmed = false
  const runs = new TeamRuns(store, async () => {
    if (!confirmed) throw new Error('Still running')
  })
  const { token } = await service.checkRemoval('h', 'w')
  const { id } = runs.start('h', 'lead', [{ id: 'a', session: 'member', worktree: 'w', isolated: true }], {})
  const force = () => service.remove('h', { worktree: 'w', token, deleteBranch: true, force: true, merged: true })
  await expect(force()).rejects.toThrow(/team run/i)
  expect(await service.merged('h')).toEqual([])
  await expect(runs.stop('h', 'lead', id)).rejects.toThrow()
  q.apply = true
  expect(await run()).toMatchObject({ action: 'KEEP' })
  await expect(force()).rejects.toThrow(/team run/i)
  expect(removed()).toEqual([])
  confirmed = true
  await runs.stop('h', 'lead', id)
  await expect(force()).rejects.toThrow(/sweep or tidy/)
  await expect(service.remove('h', { worktree: 'w', token, deleteBranch: true, force: false })).rejects.toThrow(
    /sweep or tidy/,
  )
  expect(removed()).toEqual([])
  expect(await run()).toMatchObject({ action: 'SWEEP', reason: 'removed' })
})

test('tidy rechecks isolated worktrees and releases the id for reuse only after removal', async () => {
  const { service, store, state, removed } = fixture()
  const runs = new TeamRuns(store, async () => {})
  const { id } = runs.start('h', 'lead', [{ id: 'a', session: 'member', worktree: 'w', isolated: true }], {})
  await runs.stop('h', 'lead', id)
  const { token } = await service.checkRemoval('h', 'w')
  const request = { worktree: 'w', token, deleteBranch: true, force: false }
  state.merged = false
  await expect(service.remove('h', { ...request, merged: true })).rejects.toThrow(/changed/)
  await expect(service.remove('h', request)).rejects.toThrow(/sweep or tidy/)
  expect(removed()).toEqual([])
  state.merged = true
  const lease = new WorktreeLease(store, { hostId: 'h', worktreeId: 'w' })
  await expect(service.remove('h', { ...request, merged: true })).rejects.toThrow(/team run/i)
  expect(removed()).toEqual([])
  lease.release()
  await expect(service.remove('h', request)).rejects.toThrow(/sweep or tidy/)
  await expect(service.remove('h', { ...request, merged: true })).resolves.toMatchObject({ state: 'removed' })
  await expect(service.remove('h', { ...request, token: 'stale' })).rejects.toThrow(/changed/)
})

test('a worktree being removed cannot join a team and a refused removal releases it', async () => {
  const { service, store } = fixture()
  const runs = new TeamRuns(store, async () => {})
  const start = () => runs.start('h', 'lead', [{ id: 'a', session: 'member', worktree: 'w' }], {})
  const removal = service.remove('h', { worktree: 'w', token: 'outdated', deleteBranch: false, force: false })
  const refused = expect(removal).rejects.toThrow(/changed/)
  expect(start).toThrow(/removal/i)
  await refused
  expect(start().status).toBe('running')
})
