import { randomUUID } from 'node:crypto'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Hono } from 'hono'
import { expect, test, vi } from 'vitest'
import { mountWorktreeRoutes } from '../src/git/worktree-routes.js'
import { WorktreeService } from '../src/git/worktree-service.js'
import { fixture } from './project-fixture.js'

async function rig() {
  const t = await fixture()
  const app = new Hono()
  const dropWorktree = vi.fn()
  const service = new WorktreeService(t.hosts, { dropWorktree }, undefined, t.store)
  mountWorktreeRoutes(app, service)
  const base = '/api/v1/hosts/local/worktrees'
  const post = (path: string, data: object) => app.request(base + path, { method: 'POST', body: JSON.stringify(data) })
  const input = { repoId: t.repoId, name: 'feature', baseBranch: 'main', requestId: randomUUID() }
  return { ...t, app, base, post, input, service, dropWorktree }
}
test('validates branch names and only replays recorded creates', async () => {
  const { post, input, app, base, changed, projects } = await rig()
  expect(await (await app.request(base + '/refs?repo=' + input.repoId)).json()).toMatchObject({ defaultRef: 'main' })
  expect((await post('', { ...input, name: '--force' })).status).toBe(400)
  expect((await post('', { ...input, replay: true })).status).toBe(409)
  const created = await (await post('', input)).json()
  expect(created).toMatchObject({ branch: 'feature' })
  expect(await (await post('', { ...input, replay: true })).json()).toEqual(created)
  expect((await projects.list()).worktrees).toHaveLength(2)
  expect(changed).toHaveBeenCalled()
})
test('keeps the primary checkout, pinned checkouts, ignored files, changed contents and the local branch', async () => {
  const { service, hostId, post, input, worktree, projects, path, dropWorktree, run } = await rig()
  const check = (id: string) => service.checkRemoval(hostId, id)
  const remove = (worktree: string, token: string, force = false) =>
    post('/remove', { worktree, token, force, deleteBranch: false })
  expect((await remove(worktree, (await check(worktree)).token)).status).toBe(409)
  expect(existsSync(path)).toBe(true)
  const { worktreeId: id } = await service.create(hostId, input)
  const folder = await projects.root(id)
  const initial = await check(id)
  await post('/pin', { worktree: id, pinned: true })
  expect((await remove(id, initial.token)).status).toBe(409)
  await post('/pin', { worktree: id, pinned: false })
  writeFileSync(join(folder, 'file'), 'edited')
  expect((await remove(id, initial.token)).status).toBe(409)
  expect((await remove(id, (await check(id)).token, true)).status).toBe(409)
  expect(dropWorktree).not.toHaveBeenCalled()
  writeFileSync(join(folder, 'file'), 'first\n')
  writeFileSync(join(path, '.git', 'info', 'exclude'), 'private\n')
  writeFileSync(join(folder, 'private'), 'keep')
  expect((await check(id)).localOnly?.count).toBe(1)
  expect((await remove(id, (await check(id)).token)).status).toBe(409)
  expect(existsSync(folder)).toBe(true)
  expect(run('branch', '--list', 'feature')).toContain('feature')
}, 30000)
test('external requests cannot create or remove local folders', async () => {
  const { service, input, base } = await rig()
  const app = new Hono()
  mountWorktreeRoutes(app, service, () => true)
  for (const suffix of ['', '/remove'])
    expect((await app.request(base + suffix, { method: 'POST', body: JSON.stringify(input) })).status).toBe(403)
})
