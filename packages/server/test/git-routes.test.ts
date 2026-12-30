import type { DiscardableChange } from '@pitter/protocol'
import { Hono } from 'hono'
import { expect, test } from 'vitest'
import { mountGitRoutes } from '../src/git/git-routes.js'
import { fixture } from './project-fixture.js'

async function rig() {
  const t = await fixture()
  const app = new Hono()
  mountGitRoutes(app, t.hosts)
  const base = '/api/v1/hosts/local/git/'
  const get = (path: string, query: Record<string, string> = {}) =>
    app.request(base + path + '?' + new URLSearchParams({ worktree: t.worktree, ...query }))
  const post = (path: string, body: object) =>
    app.request(base + path, { method: 'POST', body: JSON.stringify({ worktree: t.worktree, ...body }) })
  return { ...t, app, base, get, post }
}
test('reads only registered projects and validates the comparison, blame and action parameters', async () => {
  const { app, base, get, post, run } = await rig()
  expect((await app.request(base + 'status')).status).toBe(400)
  expect((await app.request(base.replace('local', 'missing') + 'status?worktree=x')).status).toBe(404)
  expect((await get('status', { worktree: 'gone' })).status).toBe(404)
  expect(await (await get('status')).json()).toMatchObject({ head: run('rev-parse', 'HEAD'), branch: 'main' })
  expect(await (await get('history')).json()).toMatchObject({ commits: [{ subject: 'initial' }] })
  expect(await (await get('branches')).json()).toContainEqual({ kind: 'local', name: 'main', current: true })
  expect(await (await get('compare')).json()).toMatchObject({ state: 'ready', base: 'main' })
  expect(await (await get('compare', { base: 'missing' })).json()).toMatchObject({ state: 'blocked', base: 'missing' })
  for (const [path, query] of [
    ['diff', { fileEncoding: 'invalid', path: 'file' }],
    ['blame', { knownHeadOid: 'HEAD', path: 'file' }],
    ['blame', { path: '../file' }],
    ['compare/diff', { path: 'file', head: 'HEAD', mergeBase: 'main' }],
  ] as const)
    expect((await get(path, query)).status).toBe(400)
  expect((await post('action', { action: { op: 'shell' } })).status).toBe(400)
  expect((await post('ignored', { paths: [] })).status).toBe(400)
  expect((await post('commit-draft', { command: 'other' })).status).toBe(400)
})
test('rejects unsafe file paths before accessing a local repository', async () => {
  const { get, post } = await rig()
  const at = { head: 'a'.repeat(40), mergeBase: 'b'.repeat(40) }
  for (const path of [
    '',
    '../a',
    '..\\a',
    '.git/config',
    '/abs',
    'C:\\a',
    'a\0b',
    'src\\..\\a',
    '.GiT/config',
    'a'.repeat(4097),
  ]) {
    expect((await get('diff', { path })).status).toBe(400)
    expect((await get('compare/diff', { ...at, path })).status).toBe(400)
    expect((await get('compare/diff', { ...at, path: 'a', oldPath: path })).status).toBe(400)
    const paths = ['src/main.ts', path]
    for (const op of ['stage', 'unstage']) {
      expect((await post('action', { action: { op, paths } })).status).toBe(400)
    }
    expect((await post('ignored', { paths })).status).toBe(400)
    const files = paths.map((path) => ({ path, area: 'staged', token: 't' }))
    expect((await post('discard', { files })).status).toBe(400)
  }
})
test('staging updates the index and a later file edit invalidates discard confirmation', async () => {
  const { get, post, put, run } = await rig()
  put('file', 'second\n')
  expect(await (await get('diff', { path: 'file' })).json()).toMatchObject({ modified: 'second\n' })
  expect((await post('action', { action: { op: 'stage', paths: ['file'] } })).status).toBe(200)
  expect(run('show', ':file')).toBe('second')
  const { files }: { files: DiscardableChange[] } = await (await get('discard')).json()
  put('file', 'third\n')
  expect(
    await (await post('discard', { files: files.map(({ path, area, token }) => ({ path, area, token })) })).json(),
  ).toMatchObject({ state: 'changed' })
  expect(run('show', ':file')).toBe('second')
})
test('refuses to mark a conflict resolved while markers remain or the file cannot be read', async () => {
  const { post, put } = await rig()
  put('file', '<<<<<<< ours\n=======\n>>>>>>> theirs')
  for (const [path, state] of [
    ['file', 'markers'],
    ['missing', 'unchecked'],
  ]) {
    expect(await (await post('resolve', { path, fix: 'resolved', force: false })).json()).toEqual({ state })
  }
})
