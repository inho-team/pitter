import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { teamHooks, remoteBases } from '../src/tasks/team-git.js'
import { TeamRuns } from '../src/tasks/team-runs.js'
import { tempStore } from './temp-store.js'

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'team git-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const cwd = join(dir, 'work')
  const remote = join(dir, 'remote.git')
  const git = (path: string, session = '', ...args: string[]) =>
    execFileSync('git', args, {
      cwd: path,
      encoding: 'utf8',
      stdio: 'pipe',
      env: {
        ...process.env,
        GIT_ALLOW_PROTOCOL: 'file',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: join(dir, 'no-config'),
        PITTER_AGENT_SESSION_ID: session === 'member' ? '' : session,
        ORCA_AGENT_SESSION_ID: session === 'lead' ? 'stale' : session,
      },
    }).trim()
  git(dir, '', 'init', '-q', '-b', 'integration', cwd)
  git(cwd, '', 'config', 'user.email', 'test@example.invalid')
  git(cwd, '', 'config', 'user.name', 'Test')
  git(cwd, '', 'commit', '-qm', 'base', '--allow-empty')
  git(dir, '', 'init', '-q', '--bare', '-b', 'integration', remote)
  git(cwd, '', 'push', remote, 'integration')
  return { cwd, remote, dir, git }
}

test('direct Git protects both roles across linked worktrees until confirmed stop', async () => {
  const { dir, cwd, remote, git } = fixture()
  const worker = join(dir, 'worker')
  git(cwd, '', 'worktree', 'add', '-qb', 'worker', worker)
  git(cwd, '', 'switch', '-c', 'topic')
  git(cwd, '', 'commit', '-qm', 'change', '--allow-empty')
  git(cwd, '', 'switch', 'integration')
  const hooks = await teamHooks(cwd)
  expect(await teamHooks(worker)).toBe(hooks)
  const store = tempStore()
  let ready = false
  const runs = new TeamRuns(store, async () => {
    if (!ready) throw Error('busy')
  })
  const { id } = runs.start(
    'h',
    'lead',
    [{ id: 'task', session: 'member', worktree: 'worker' }],
    {},
    { dirs: [hooks], bases: ['origin/integration', 'main'], caller: 'lead-alias' },
  )
  const base = git(cwd, '', 'rev-parse', 'HEAD')
  for (const [role, path] of [
    ['lead', cwd],
    ['member', worker],
  ] as const) {
    for (const mode of ['--ff-only', '--no-ff']) {
      expect(() => git(path, role, 'merge', mode, '--no-edit', 'topic')).toThrow(/Pitter team run/)
      expect(git(path, '', 'rev-parse', 'HEAD')).toBe(base)
      expect(git(path, '', 'status', '--porcelain')).toBe('')
    }
    expect(() => git(path, role, 'push', remote, 'topic:refs/heads/integration')).toThrow(/Pitter team run/)
    expect(() => git(path, role, 'push', remote, 'topic:refs/heads/main')).toThrow(/Pitter team run/)
    expect(git(remote, '', 'rev-parse', 'integration')).toBe(base)
  }
  git(worker, 'member', 'commit', '--allow-empty', '-qm', 'safe work')
  git(worker, 'member', 'push', remote, 'HEAD:refs/heads/feature')
  git(cwd, 'unrelated', 'push', remote, 'topic:refs/heads/main')
  await expect(runs.stop('h', 'lead', id)).rejects.toThrow()
  expect(() => git(cwd, 'lead-alias', 'merge', 'topic')).toThrow(/Pitter team run/)
  ready = true
  await new TeamRuns(store, async () => {}).stop('h', 'lead', id)
  expect(existsSync(join(hooks, 'pre-push'))).toBe(false)
  git(cwd, 'lead', 'merge', '--ff-only', 'topic')
  git(cwd, 'lead', 'push', remote, 'HEAD:integration')
}, 60000)

test('existing hooks are preserved and failed installation rolls back', async () => {
  const { cwd, git } = fixture()
  const hooks = await teamHooks(cwd)
  const file = join(hooks, 'reference-transaction')
  writeFileSync(file, 'existing')
  const runs = new TeamRuns(tempStore(), async () => {})
  expect(() =>
    runs.start(
      'h',
      'lead',
      [{ id: 'task', session: 'member', worktree: 'worker' }],
      {},
      { dirs: [hooks], bases: ['main'], caller: 'lead' },
    ),
  ).toThrow(/protect/)
  expect(readFileSync(file, 'utf8')).toBe('existing')
  expect(existsSync(join(hooks, 'pre-push'))).toBe(false)
  expect(runs.hasActive()).toBe(false)
  git(cwd, '', 'config', 'core.hooksPath', 'custom')
  await expect(teamHooks(cwd)).rejects.toThrow(/protect/)
}, 20000)

test('overlapping teams keep independent guards and reject a merge before applying files', async () => {
  const { cwd, git, remote } = fixture()
  git(cwd, '', 'switch', '-c', 'change')
  writeFileSync(join(cwd, 'payload'), 'topic')
  git(cwd, '', 'add', 'payload')
  git(cwd, '', 'commit', '-qm', 'change')
  git(cwd, '', 'switch', 'integration')
  const dir = await teamHooks(cwd)
  const runs = new TeamRuns(tempStore(), async () => {})
  const start = (lead: string) =>
    runs.start(
      'h',
      lead,
      [{ id: lead + '-task', session: lead + '-member', worktree: 'worker' }],
      {},
      { dirs: [dir], bases: ['integration'], caller: lead },
    )
  const a = start('a'),
    b = start('b')
  await runs.stop('h', 'a', a.id)
  expect(() => git(cwd, 'b', 'merge', '--ff-only', 'change')).toThrow(/Pitter team run/)
  expect(existsSync(join(cwd, 'payload'))).toBe(false)
  expect(git(cwd, '', 'status', '--porcelain')).toBe('')
  expect(() => git(cwd, 'b-member', 'push', remote, 'change:integration', 'change:feature')).toThrow(/Pitter team run/)
  expect(git(remote, '', 'branch', '--list', 'feature')).toBe('')
  git(cwd, 'a', 'push', remote, 'change:integration')
  const hook = join(dir, 'pre-push')
  writeFileSync(hook, 'replaced by owner')
  await runs.stop('h', 'b', b.id)
  expect(readFileSync(hook, 'utf8')).toBe('replaced by owner')
}, 30000)

test('protects the remote default even when the lead has a topic checked out', async () => {
  const { cwd, remote, git } = fixture()
  git(cwd, '', 'remote', 'add', 'origin', remote)
  git(cwd, '', 'switch', '-c', 'feature')
  await expect(remoteBases(cwd)).rejects.toMatchObject({ status: 403 })
  git(cwd, '', 'fetch', 'origin')
  git(cwd, '', 'remote', 'set-head', 'origin', 'integration')
  const bases = await remoteBases(cwd)
  expect(bases).toEqual(['integration'])
  const runs = new TeamRuns(tempStore(), async () => {})
  runs.start(
    'h',
    'lead',
    [{ id: 'task', session: 'member', worktree: 'worker' }],
    {},
    { dirs: [await teamHooks(cwd)], bases, caller: 'lead' },
  )
  git(cwd, '', 'commit', '--allow-empty', '-qm', 'change')
  expect(() => git(cwd, 'member', 'push', 'origin', 'HEAD:integration')).toThrow(/Pitter team run/)
})
