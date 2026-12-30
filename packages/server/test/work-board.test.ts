import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { WorktreeMove } from '@pitter/protocol'
import { openStore } from '../src/storage/store.js'
import { HostsService } from '../src/hosts/hosts-service.js'
import { localProfile, register } from './local-workflow-fixture.js'

test('a board move survives restart, stays on one host and can be cleared', async () => {
  const dir = localProfile()
  const { hostId: id, roots } = await register(dir, [join(dir, 'project')])
  const worktree = roots[0]!.worktree
  let store = openStore(dir)
  let hosts = new HostsService(store, () => {})
  try {
    hosts.start()
    const changed = vi.fn()
    hosts.on('tree', changed)
    hosts.moveCard(id, { worktree, status: 'review', order: 1.5 })
    expect(changed).toHaveBeenCalledWith(id)
    hosts.moveCard('other', { worktree, status: 'done', order: 3 })
    expect((await hosts.tree(id))[0]?.worktrees[0]?.board).toMatchObject({ status: 'review', order: 1.5 })
    hosts.stop()
    store.close()
    store = openStore(dir)
    hosts = new HostsService(store, () => {})
    hosts.start()
    expect((await hosts.tree(id))[0]?.worktrees[0]?.board).toMatchObject({ status: 'review', order: 1.5 })
    hosts.moveCard(id, { worktree, status: null })
    expect((await hosts.tree(id))[0]?.worktrees[0]?.board).toBeUndefined()
    expect(WorktreeMove.safeParse({ worktree: 'w', status: 'bad' }).success).toBe(false)
  } finally {
    hosts.stop()
    store.close()
  }
})
