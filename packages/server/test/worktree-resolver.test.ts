import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect, vi } from 'vitest'
import type { ChannelRun } from '@pitter/protocol'
import { resolveWorktree, type Inventory } from '../src/channels/worktree-resolver.js'
import { rig, repo } from './cli-fixture.js'

const run = (): ChannelRun => ({
  id: 'abcdef123',
  messageId: 'msg',
  memberId: 'lead',
  origin: 'msg',
  state: 'waiting',
  ref: null,
})
test('one unambiguous repository creates an isolated tree without altering a dirty base', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-tree-'))
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' })
  try {
    git('init', '-b', 'main')
    const file = join(dir, 'example.txt')
    writeFileSync(file, 'base')
    git('add', 'example.txt')
    git(
      '-c',
      'user.name=Example',
      '-c',
      'user.email=me@example.com',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '-m',
      'base',
    )
    writeFileSync(file, 'pending')
    const { hosts, ids, deps } = await rig([{ name: 'test', repos: [repo({ path: dir })] }])
    const request = run()
    const save = vi.fn()
    const inventory: Inventory = {
      hosts,
      base: deps.defaultBaseRef,
      create: async (_, q) => {
        expect(save).toHaveBeenCalledOnce()
        expect(q.setup).toBe('skip')
        const path = join(dir, 'linked')
        git('worktree', 'add', '-b', q.name, path, q.baseBranch!)
        return { path, id: 'new', branch: q.name, setupSkipped: true, baseChanged: false }
      },
    }
    expect(await resolveWorktree(inventory, request, undefined, true, save)).toEqual({
      hostId: ids[0],
      worktreeId: 'new',
    })
    expect(readFileSync(join(dir, 'linked', 'example.txt'), 'utf8')).toBe('base')
    expect(readFileSync(file, 'utf8')).toBe('pending')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
test('an explicit tree is checked before dispatch and ambiguity never creates a tree', async () => {
  const { hosts, ids, deps } = await rig([{ name: 'test', repos: [repo(), repo({ id: 'other' })] }])
  const create = vi.fn(deps.createWorktree)
  const inventory = { hosts, base: deps.defaultBaseRef, create }
  const ref = { hostId: ids[0]!, worktreeId: 'r1::/p/krill' }
  expect(await resolveWorktree(inventory, run(), ref, false, vi.fn())).toEqual(ref)
  for (const source of [undefined, { ...ref, worktreeId: 'missing' }])
    await expect(resolveWorktree(inventory, run(), source, false, vi.fn())).rejects.toThrow('Choose a project folder.')
  const stale = { ...ref, worktreeId: 'missing' }
  expect(await resolveWorktree(inventory, run(), [stale, ref], false, vi.fn())).toEqual(ref)
  await expect(resolveWorktree(inventory, run(), [stale, ref], true, vi.fn())).rejects.toThrow(
    'Choose a project folder.',
  )
  const list = await hosts.worktrees(ref.hostId)
  vi.spyOn(hosts, 'worktrees').mockResolvedValue({ ...list, truncated: true })
  await expect(resolveWorktree(inventory, run(), [stale, ref], false, vi.fn())).rejects.toThrow(
    'Choose a project folder.',
  )
  expect(create).not.toHaveBeenCalled()
})

test('an uncertain folder creation keeps the same request and hides the underlying error', async () => {
  const { hosts, deps } = await rig([{ name: 'test', repos: [repo({ worktreeBaseRef: 'main' })] }])
  const create = vi.fn(deps.createWorktree).mockRejectedValue(new Error('selector_not_found'))
  const request = run()
  const inventory = { hosts, base: deps.defaultBaseRef, create }
  for (const replay of [false, true]) {
    await expect(resolveWorktree(inventory, request, undefined, true, vi.fn())).rejects.toThrow(
      'Could not confirm whether the new folder was created. Check the project folders before trying again.',
    )
    expect(create).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ replay, requestId: create.mock.calls[0]![1].requestId }),
    )
  }
})
