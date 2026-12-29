import { resolve } from 'node:path'
import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { rig } from './helpers.js'

test('project add resolves the chosen directory and requests approval only on this computer', async () => {
  const r = rig({ reply: { id: 'p', worktree: 'w', path: '/projects/my folder' } })
  expect(await run(['project', 'add', 'my folder', '--json'], r.io)).toBe(0)
  expect(r.calls[0]?.body).toEqual({ path: resolve(r.io.cwd, 'my folder') })
  expect(JSON.parse(r.out())).toMatchObject({ id: 'p', worktree: 'w' })
  r.io.env.PITTER_CONNECTION = 'remote'
  expect(await run(['project', 'add', '.'], r.io)).not.toBe(0)
  expect(r.calls).toHaveLength(1)
})
test('lists registered project paths', async () => {
  const r = rig({ reply: { projects: [{ id: 'id', name: 'folder', path: '/project/folder' }] } })
  expect(await run(['project', 'list'], r.io)).toBe(0)
  expect(r.out()).toContain('/project/folder')
})
