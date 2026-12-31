import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { ticketWorktrees } from '../src/git/ticket-worktree.js'
import { fixture } from './project-fixture.js'

test('ticket folders share only opted-in caches and keep independent ignored files across retries', async () => {
  const { path, run, put, projects, hosts, hostId, worktree, store } = await fixture()
  put('.gitignore', '.worktreeinclude\n.env\n.cache/\nnode_modules/\nmissing\nfile\n')
  run('add', '.gitignore')
  run('commit', '-qm', 'ignore local files')
  put('file', 'local tracked change')
  put('.worktreeinclude', '# private\r\n.env\r\n.cache/\nfile\nmissing\npublic\n../outside\n')
  put('.env', 'fixture')
  put('public', 'untracked')
  for (const name of ['.cache', 'node_modules']) mkdirSync(join(path, name))
  put('.cache/item', 'shared')
  const source = { hostId, worktreeId: worktree }
  const place = await ticketWorktrees(hosts, store)('ticket', source)
  const dir = await projects.root(place.worktreeId)
  expect(readFileSync(join(dir, '.env'), 'utf8')).toBe('fixture')
  expect(readFileSync(join(dir, 'file'), 'utf8').trim()).toBe('first')
  expect(readFileSync(join(dir, '.cache/item'), 'utf8')).toBe('shared')
  expect(realpathSync(join(dir, '.cache'))).toBe(realpathSync(join(path, '.cache')))
  for (const name of ['public', 'missing', 'node_modules', '.worktreeinclude'])
    expect(existsSync(join(dir, name))).toBe(false)
  writeFileSync(join(dir, '.env'), 'changed')
  expect(await ticketWorktrees(hosts, store)('ticket', source)).toEqual(place)
  expect(readFileSync(join(path, '.env'), 'utf8')).toBe('fixture')
  expect(readFileSync(join(dir, '.env'), 'utf8')).toBe('changed')
  run('-C', dir, 'branch', '-m', 'other')
  await expect(ticketWorktrees(hosts, store)('ticket', source)).rejects.toThrow()
}, 30000)

test('a tracked manifest cannot opt a project into sharing local files', async () => {
  const { run, put, projects, hosts, hostId, worktree, store } = await fixture()
  put('.worktreeinclude', '.env')
  put('.gitignore', '.env\n')
  run('add', '.worktreeinclude', '.gitignore')
  run('commit', '-qm', 'tracked list')
  put('.env', 'private')
  const assign = ticketWorktrees(hosts, store)
  const source = { hostId, worktreeId: worktree }
  const first = assign('ticket', source)
  await expect(assign('ticket', source)).rejects.toThrow()
  const place = await first
  const dir = await projects.root(place.worktreeId)
  expect(existsSync(join(dir, '.env'))).toBe(false)
  await expect(assign('ticket', place)).rejects.toThrow()
}, 15000)
