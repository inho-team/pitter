import { mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { ProjectDefaults, ProjectScope } from '@pitter/protocol'
import { LocalProjects } from '../src/projects/local-projects.js'
import { ProjectDefaultsStore } from '../src/projects/project-defaults.js'
import { openStore } from '../src/storage/store.js'

async function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-defaults-'))
  let store = openStore(dir)
  onTestFinished(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const path = join(dir, 'one')
  const other = join(dir, 'two')
  mkdirSync(path)
  mkdirSync(other)
  const projects = new LocalProjects(store, () => {})
  const one = await projects.register(path)
  const two = await projects.register(other)
  const members = [
    { id: 'bot', engine: 'codex' as const },
    { id: 'other', engine: 'antigravity' as const },
  ]
  const teams = [{ id: 'team', memberIds: ['bot'] }]
  const open = () =>
    new ProjectDefaultsStore(
      store,
      {
        async worktrees(hostId) {
          if (!['a', 'b'].includes(hostId)) throw new Error('Disconnected')
          return new LocalProjects(store, () => {}).list()
        },
      },
      () => ({ teams, members }),
    )
  return {
    scope: { hostId: 'a', projectId: one.id },
    one,
    two,
    path,
    teams,
    defaults: open(),
    restart() {
      store.close()
      store = openStore(dir)
      return open()
    },
  }
}

test('project defaults persist by host and project without inheriting from a different registration', async () => {
  const { defaults, scope, one, two, restart } = await fixture()
  const values = ProjectDefaults.parse({
    teamId: 'team',
    leadId: 'bot',
    worktreeId: one.worktree,
    engine: 'codex',
    model: 'model',
    effort: 'medium',
    language: 'ko',
    instructions: 'Review changes.',
    access: 'ask',
    limit: 2,
  })
  await defaults.replace(scope, values)
  const saved = restart()
  expect(await saved.read(scope)).toEqual(values)
  expect(await saved.read({ ...scope, hostId: 'b' })).toEqual({})
  expect(await saved.read({ ...scope, projectId: two.id })).toEqual({})
  await saved.replace(scope, {})
  expect(await saved.read(scope)).toEqual({})
})

test('invalid references cannot replace saved defaults and stale membership fails closed', async () => {
  const { defaults, scope, two, teams } = await fixture()
  await defaults.replace(scope, { teamId: 'team', leadId: 'bot' })
  for (const input of [
    { teamId: 'missing' },
    { leadId: 'missing' },
    { teamId: 'team', leadId: 'other' },
    { worktreeId: two.worktree },
    { leadId: 'other', access: 'auto' as const },
  ])
    await expect(defaults.replace(scope, input)).rejects.toThrow()
  expect(await defaults.read(scope)).toEqual({ teamId: 'team', leadId: 'bot' })
  teams[0]!.memberIds = []
  await expect(defaults.read(scope)).rejects.toThrow()
})

test('a replaced directory or disconnected host cannot read or write saved defaults', async () => {
  const { defaults, scope, path } = await fixture()
  await defaults.replace(scope, { language: 'ko' })
  renameSync(path, path + '-old')
  mkdirSync(path)
  for (const target of [scope, { ...scope, hostId: 'missing' }]) {
    await expect(defaults.read(target)).rejects.toThrow()
    await expect(defaults.replace(target, {})).rejects.toThrow()
  }
})

test('defaults reject unsupported permissions, legacy agents, out-of-range limits and project edits', () => {
  for (const input of [
    { engine: 'antigravity', access: 'auto' },
    { engine: 'gemini' },
    { access: 'all' },
    { limit: 0 },
    { limit: 17 },
    { limit: 1.5 },
    { language: 'xx' },
    { model: 'a\nb' },
    { instructions: '\0' },
    { displayName: 'rename' },
    { path: '/tmp' },
    { hostId: 'other' },
  ])
    expect(ProjectDefaults.safeParse(input).success).toBe(false)
  expect(ProjectScope.safeParse({ hostId: '', projectId: 'repo' }).success).toBe(false)
})
