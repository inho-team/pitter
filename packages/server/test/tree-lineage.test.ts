import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { HostsService } from '../src/hosts/hosts-service.js'
import { openStore } from '../src/storage/store.js'
import { localProfile, register } from './local-workflow-fixture.js'

async function treeOf() {
  const dir = localProfile()
  const { hostId, roots } = await register(
    dir,
    ['a', 'b', 'c'].map((name) => join(dir, name)),
  )
  const store = openStore(dir)
  const hosts = new HostsService(store, () => {}, 60000)
  hosts.start()
  onTestFinished(() => {
    hosts.stop()
    store.close()
  })
  return { hosts, hostId, roots, projects: hosts.localProjects(hostId)!, tree: () => hosts.tree(hostId) }
}

test('tree: carries parents, favorites and the names of repository groups', async () => {
  const { roots, projects, tree } = await treeOf()
  const a = roots[0]!,
    b = roots[1]!
  projects.setGroups([
    { id: 'g1', name: 'Work' },
    { id: 'g2', name: 'Web', parentId: 'g1' },
    { id: 'gone', name: 'Old' },
  ])
  projects.setGroup(a.id, 'g2')
  projects.setGroup(b.id, 'gone')
  projects.setGroups([
    { id: 'g1', name: 'Work' },
    { id: 'g2', name: 'Web', parentId: 'g1' },
  ])
  projects.setParent(b.worktree, a.worktree)
  projects.pin(b.worktree, true)
  const snapshot = await tree()
  expect(snapshot.map((r) => r.group)).toEqual([{ id: 'g2', name: 'Work / Web' }, undefined, undefined])
  expect(snapshot[0]!.worktrees[0]).not.toHaveProperty('parentId')
  expect(snapshot[1]!.worktrees[0]).toMatchObject({ id: b.worktree, parentId: a.worktree, pinned: true })
})

test('ungrouped local projects have no group label', async () => {
  const { tree } = await treeOf()
  expect((await tree()).map((r) => r.group)).toEqual([undefined, undefined, undefined])
})
test('shows an ordinary folder in the tree', async () => {
  const { tree, roots } = await treeOf()
  const first = (await tree())[0]
  expect(first?.folderOnly).toBe(true)
  expect(first?.worktrees[0]?.rootPath).toBe(roots[0]!.path)
})
test('hidden repositories stay registered and are omitted from the tree until restored', async () => {
  const { hosts, hostId, roots, projects, tree } = await treeOf()
  const told = vi.fn()
  hosts.on('tree', told)
  const b = roots[1]!
  expect(projects.isHidden(b.worktree)).toBe(false)
  projects.setHidden(b.id, true)
  expect(told).toHaveBeenCalledWith(hostId)
  projects.setHidden(b.id, true)
  expect(told).toHaveBeenCalledTimes(1)
  expect(projects.isHidden(b.worktree)).toBe(true)
  expect(projects.isHidden(roots[0]!.worktree)).toBe(false)
  expect((await projects.list()).repos.find((r) => r.id === b.id)?.hidden).toBe(true)
  expect((await tree()).map((r) => r.id)).not.toContain(b.id)
  told.mockClear()
  projects.setHidden(b.id, false)
  expect(told).toHaveBeenCalledWith(hostId)
  expect((await tree()).map((r) => r.id)).toContain(b.id)
})
