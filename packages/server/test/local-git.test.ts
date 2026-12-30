import { execFileSync } from 'node:child_process'
import {
  mkdtempSync,
  realpathSync,
  writeFileSync,
  readFileSync,
  rmSync,
  mkdirSync,
  symlinkSync,
  linkSync,
  chmodSync,
  statSync,
  existsSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { GitBlame } from '@pitter/protocol'
import { discard, discardable, DiscardChanged } from '../src/projects/discard.js'
import { localGit } from '../src/projects/local-git.js'
import type { ProjectPorts } from '../src/projects/project-ports.js'

const folders: string[] = []
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { force: true, recursive: true })
})

function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'pitter git ')))
  folders.push(root)
  const cwd = join(root, 'project files')
  mkdirSync(cwd)
  const run = (...args: string[]) =>
    execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
    }).trim()
  run('init', '-b', 'main')
  run('config', 'user.name', 'Example')
  run('config', 'user.email', 'me@example.com')
  run('config', 'commit.gpgSign', 'false')
  run('config', 'core.autocrlf', 'false')
  run('config', 'core.hooksPath', join(root, 'hooks'))
  const file = (name: string) => join(cwd, name)
  const write = (name: string, text: string | Buffer) => writeFileSync(file(name), text)
  write('one.txt', 'old\nline\n')
  write('.gitignore', 'ignored\n')
  run('add', '.')
  run('commit', '-m', 'Initial')
  const git = localGit(async (id) => {
    if (id !== 'w') throw new Error('unknown')
    return cwd
  }) satisfies ProjectPorts['git']
  return { root, cwd, run, file, write, git }
}

it('reads the index, working files, history, ignored files and line ownership', async () => {
  const { git, write, run } = fixture()
  write('one.txt', 'index\nline\n')
  run('add', 'one.txt')
  write('one.txt', 'edited\nline\n')
  write('ignored', 'hidden')
  write('new file', 'new')
  expect((await git.status(null, 'w')).changes).toEqual([
    { area: 'staged', status: 'M', path: 'one.txt', added: 1, removed: 1 },
    { area: 'unstaged', status: 'M', path: 'one.txt', added: 1, removed: 1 },
    { area: 'untracked', status: 'U', path: 'new file' },
  ])
  expect(await git.ignored(null, 'w', ['ignored', 'one.txt'])).toEqual(['ignored'])
  expect(await git.diff(null, 'w', 'one.txt', false)).toEqual({
    kind: 'text',
    original: 'index\nline\n',
    modified: 'edited\nline\n',
  })
  expect(await git.diff(null, 'w', 'one.txt', true)).toMatchObject({
    original: 'old\nline\n',
    modified: 'index\nline\n',
  })
  const blame = GitBlame.parse(await git.blame(null, 'w', 'one.txt'))
  expect(blame).toMatchObject({ kind: 'ready', headText: 'old\nline\n', ranges: [1, 2, 0] })
  expect(await git.blame(null, 'w', 'one.txt', run('rev-parse', 'HEAD'))).toEqual({ kind: 'unchanged' })
  expect(await git.history(null, 'w', { all: false, limit: 1 })).toMatchObject({
    hasMore: false,
    commits: [{ subject: 'Initial', refs: [{ name: 'main', kind: 'head' }] }],
  })
}, 30000)

it('switches safely and compares a rename between immutable commits', async () => {
  const { git, run, write } = fixture()
  const head = run('rev-parse', 'HEAD')
  await git.act(null, 'w', { op: 'createBranch', name: 'topic', startPoint: head })
  run('mv', 'one.txt', 'new name')
  expect(await git.diff(null, 'w', 'new name', true)).toMatchObject({ original: 'old\nline\n' })
  await git.act(null, 'w', { op: 'commit', message: 'Move file' })
  const result = await git.compare(null, 'w', 'main')
  expect(result).toMatchObject({
    state: 'ready',
    mergeBase: head,
    files: [{ status: 'R', oldPath: 'one.txt', path: 'new name' }],
  })
  if (result.state !== 'ready') throw new Error('Missing comparison')
  write('new name', 'dirty')
  expect(await git.compareDiff(null, 'w', { ...result, path: 'new name', oldPath: 'one.txt' })).toMatchObject({
    modified: 'old\nline\n',
  })
  expect(await git.branches(null, 'w')).toContainEqual({ kind: 'local', name: 'topic', current: true })
  expect((await git.history(null, 'w', { limit: 1, all: true })).hasMore).toBe(true)
  await expect(git.act(null, 'w', { op: 'switch', kind: 'local', name: 'main' })).rejects.toThrow()
  expect(run('branch', '--show-current')).toBe('topic')
}, 30000)

it('rejects escapes, parent repositories, option injection and expanding pathspecs', async () => {
  const { root, file, git, write, run } = fixture()
  writeFileSync(join(root, 'outside'), 'secret')
  symlinkSync(root, file('link'), 'junction')
  mkdirSync(file('plain'))
  await expect(localGit(async () => file('plain')).status(null, 'w')).rejects.toThrow()
  await expect(git.status(null, 'unknown')).rejects.toThrow()
  for (const name of ['../outside', 'link/outside', 'link', '.git/config', ':(glob)*', 'C:\\outside']) {
    await expect(git.diff(null, 'w', name, false)).rejects.toThrow()
  }
  await expect(git.act(null, 'w', { op: 'switch', name: '--discard-changes', kind: 'new' })).rejects.toThrow()
  write('a[1]', 'exact')
  write('a1', 'other')
  await git.act(null, 'w', { op: 'stage', paths: ['a[1]'] })
  expect(run('diff', '--cached', '--name-only')).toBe('a[1]')
  await git.act(null, 'w', { op: 'unstage', paths: ['a[1]'] })
  expect(run('diff', '--cached', '--name-only')).toBe('')
}, 30000)

it('rechecks bytes before discarding and preserves unstaged work', async () => {
  const { git, file, write, run } = fixture()
  write('one.txt', 'staged')
  run('add', 'one.txt')
  write('one.txt', 'edited')
  write('binary', Buffer.from([0, 1]))
  const files = await discardable(git, null, 'w')
  write('binary', Buffer.from([0, 2]))
  await expect(discard(git, null, { worktree: 'w', files })).rejects.toBeInstanceOf(DiscardChanged)
  expect(run('diff', '--cached', '--name-only')).toBe('one.txt')
  expect(await discard(git, null, { worktree: 'w', files: files.filter((f) => f.area === 'staged') })).toEqual({
    kept: ['one.txt'],
  })
  expect(readFileSync(file('one.txt'), 'utf8')).toBe('edited')
  await discard(git, null, { worktree: 'w', files: await discardable(git, null, 'w') })
  expect(existsSync(file('binary'))).toBe(false)
  expect(readFileSync(file('one.txt'), 'utf8')).toBe('old\nline\n')
}, 30000)

it('refuses stale aborts and continues a reviewed merge', async () => {
  const { git, write, run } = fixture()
  run('switch', '-c', 'topic')
  write('one.txt', 'other')
  run('commit', '-am', 'Other')
  run('switch', 'main')
  write('one.txt', 'main')
  run('commit', '-am', 'Main')
  expect(() => run('merge', 'topic')).toThrow()
  const { head, run: token, operation } = await git.status(null, 'w')
  expect(operation).toBe('merge')
  expect(await git.act(null, 'w', { op: 'abort', operation: 'merge', run: 'stale' })).toEqual({
    ok: true,
    note: 'stale',
  })
  write('one.txt', 'fixed')
  await git.resolve(null, 'w', 'one.txt', 'resolved')
  await git.act(null, 'w', { op: 'continue', head, operation: 'merge', run: token })
  expect(run('show', 'HEAD:one.txt')).toBe('fixed')
  expect(run('rev-list', '--parents', '-1', 'HEAD').split(' ')).toHaveLength(3)
}, 30000)

it('preserves recreated ignored files when undoing a staged deletion', async () => {
  const { git, run, file, write } = fixture()
  run('rm', 'one.txt')
  write('.gitignore', 'ignored\none.txt\n')
  write('one.txt', 'private')
  const files = (await discardable(git, null, 'w')).filter((c) => c.area === 'staged')
  expect(await discard(git, null, { worktree: 'w', files })).toEqual({ kept: ['one.txt'] })
  expect(readFileSync(file('one.txt'), 'utf8')).toBe('private')
}, 30000)

it('blocks implicit transfers and lets a project hook veto a commit', async () => {
  const { git, root, run, write } = fixture()
  run('remote', 'add', 'origin', join(root, 'private'))
  await expect(git.act(null, 'w', { op: 'fetch' })).rejects.toThrow()
  if (process.platform === 'win32') return
  mkdirSync(join(root, 'hooks'))
  writeFileSync(join(root, 'hooks', 'pre-commit'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  write('one.txt', 'proposed')
  await git.act(null, 'w', { op: 'stage', paths: ['one.txt'] })
  await expect(git.act(null, 'w', { op: 'commit', message: 'Blocked' })).rejects.toThrow()
  expect(run('show', 'HEAD:one.txt')).toBe('old\nline')
}, 30000)

it('refuses linked file contents in the working tree, index, history and discard preview', async () => {
  const { root, file, git, run } = fixture()
  const outside = join(root, 'external')
  writeFileSync(outside, 'outside the project')
  rmSync(file('one.txt'))
  linkSync(outside, file('one.txt'))
  const head = run('rev-parse', 'HEAD')
  const path = 'one.txt'
  await expect(git.diff(null, 'w', path, false)).rejects.toThrow()
  await expect(git.diff(null, 'w', path, true)).rejects.toThrow()
  await expect(git.blame(null, 'w', path)).rejects.toThrow()
  await expect(git.compareDiff(null, 'w', { mergeBase: head, head, path })).rejects.toThrow()
  await expect(git.act(null, 'w', { op: 'stage', paths: [path] })).rejects.toThrow()
  expect(await discardable(git, null, 'w')).toEqual([])
  expect(run('show', ':one.txt')).toBe('old\nline')
  expect(readFileSync(outside, 'utf8')).toBe('outside the project')
}, 30000)

it('refuses metadata aliases and reserved names even for absent files', async () => {
  const { git } = fixture()
  for (const path of [
    'GIT~1/config',
    '.git./config',
    'nested/.git/config',
    'aux.txt',
    '.pitter-save-example',
    '.g\u200cit/config',
  ]) {
    await expect(git.diff(null, 'w', path, false)).rejects.toThrow()
  }
}, 30000)

it.each(['--assume-unchanged', '--skip-worktree'])(
  'preserves edits hidden by %s when discarding staged changes',
  async (flag) => {
    const { git, run, write, file } = fixture()
    write('one.txt', 'staged')
    run('add', 'one.txt')
    run('update-index', flag, 'one.txt')
    write('one.txt', 'unreviewed local edit')
    const files = await git.discardPreview('w')
    expect(files.map((f) => f.area)).toEqual(['staged'])
    expect(await git.discardChecked('w', files)).toEqual({ kept: ['one.txt'] })
    expect(readFileSync(file('one.txt'), 'utf8')).toBe('unreviewed local edit')
    expect(run('show', ':one.txt')).toBe('old\nline')
  },
  30000,
)

it.skipIf(process.platform === 'win32')(
  'preserves an executable bit ignored by Git',
  async () => {
    const { git, run, file, write } = fixture()
    run('config', 'core.fileMode', 'false')
    write('one.txt', 'staged')
    run('add', 'one.txt')
    chmodSync(file('one.txt'), 0o755)
    expect(await git.discardChecked('w', await git.discardPreview('w'))).toEqual({ kept: ['one.txt'] })
    expect(statSync(file('one.txt')).mode & 0o100).toBe(0o100)
  },
  30000,
)

it('discards a staged change when the working bytes and mode match the index', async () => {
  const { git, run, file, write } = fixture()
  write('one.txt', 'staged')
  run('add', 'one.txt')
  expect(await git.discardChecked('w', await git.discardPreview('w'))).toEqual({ kept: [] })
  expect(readFileSync(file('one.txt'), 'utf8')).toBe('old\nline\n')
}, 30000)

it('reports a saved commit when no push destination is configured', async () => {
  const { git, write, run } = fixture()
  write('one.txt', 'new content\n')
  run('add', 'one.txt')
  run('config', 'branch.main.remote', 'unconfigured')
  await expect(git.act(null, 'w', { op: 'commit', message: 'Saved', push: true })).rejects.toThrow('Committed locally')
  expect(run('log', '-1', '--format=%s')).toBe('Saved')
  expect(run('rev-list', '--count', 'HEAD')).toBe('2')
})

it('reports a duplicate branch without exposing its name', async () => {
  const { git, run } = fixture()
  run('branch', 'private-branch-name')
  await expect(git.act(null, 'w', { op: 'switch', kind: 'new', name: 'private-branch-name' })).rejects.toThrow(
    /^That branch already exists\. Choose another name\.$/,
  )
})
