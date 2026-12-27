import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, test, vi } from 'vitest'
import { WorktreeMove } from '@pitter/protocol'
import { openStore } from '../src/storage/store.js'
import { HostsService } from '../src/hosts/hosts-service.js'
import { fakeOrca } from './fake-orca.js'

test('a board move survives restart, stays on one host and can be cleared', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-'))
  const { deps } = fakeOrca()
  let store = openStore(dir)
  let hosts = new HostsService(store, deps, () => {})
  try {
    const { id } = await hosts.addLocal('first')
    const other = await hosts.addFromCode('second', 'fake')
    const changed = vi.fn()
    hosts.on('tree', changed)
    hosts.moveCard(id, { worktree: 'wt-1', status: 'review', order: 1.5 })
    expect(changed).toHaveBeenCalledWith(id)
    expect((await hosts.tree(other.id))[0]?.worktrees[0]?.board).toBeUndefined()
    store.close()
    store = openStore(dir)
    hosts = new HostsService(store, deps, () => {})
    hosts.start()
    expect((await hosts.tree(id))[0]?.worktrees[0]?.board).toMatchObject({ status: 'review', order: 1.5 })
    hosts.moveCard(id, { worktree: 'wt-1', status: null })
    expect((await hosts.tree(id))[0]?.worktrees[0]?.board).toBeUndefined()
    expect(WorktreeMove.safeParse({ worktree: 'w', status: 'bad' }).success).toBe(false)
  } finally {
    hosts.stop()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
