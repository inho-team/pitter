import { randomUUID } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { LocalCleanup } from '../src/hosts/local-cleanup.js'
import { LocalProjects, projectGit } from '../src/projects/local-projects.js'
import { openStore } from '../src/storage/store.js'
import { WorktreeLease, isolatedKey } from '../src/storage/team-worktrees.js'
import type { CleanupContext } from '../src/hosts/local-cleanup-policy.js'

async function fixture() {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'pitter-cleanup-')))
  const main = join(dir, 'repo')
  mkdirSync(main)
  const store = openStore(join(dir, 'data'))
  const projects = new LocalProjects(store, () => {})
  const busy = new Set<string>()
  const context: CleanupContext = { host: 'host', occupied: async () => busy, runs: () => [], removed: vi.fn() }
  const cleanup = new LocalCleanup(store, projects, context)
  onTestFinished(async () => {
    await cleanup.stop()
    vi.useRealTimers()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const commit = (path: string) =>
    projectGit(
      path,
      '-c',
      'user.name=Test',
      '-c',
      'user.email=me@example.com',
      '-c',
      'commit.gpgSign=false',
      'commit',
      '-am',
      'test',
    )
  await projectGit(main, 'init', '-b', 'main')
  writeFileSync(join(main, '.gitignore'), '.env\n')
  writeFileSync(join(main, 'a'), 'original')
  await projectGit(main, 'add', '.')
  await commit(main)
  const { id } = await projects.register(main)
  async function create(name: string) {
    const requestId = randomUUID()
    const { worktreeId } = await projects.create({ name, requestId, repoId: id, baseBranch: 'main' })
    const tree = await projects.checkout(worktreeId)
    expect(tree.path).toBe(join(dir, 'pitter-' + requestId))
    expect(tree.isMain).toBe(false)
    return tree
  }
  const before = cleanup.get()
  const rules = { ...before, merged: { enabled: true } }
  return { dir, main, store, projects, busy, context, cleanup, commit, create, before, rules, id }
}
test(
  'opt-in starts one timer, deletes only a landed checkout, preserves branches and persists the report',
  async () => {
    const { main, create, commit, cleanup, before, rules, context, store, projects } = await fixture()
    const w = await create('topic')
    expect(cleanup.report()).toEqual({ running: false, nextRunAt: null, runs: [] })
    writeFileSync(join(w.path, 'a'), 'changed')
    await commit(w.path)
    expect((await cleanup.preview({ before, rules })).remove).toEqual([])
    await projectGit(main, 'merge', '--ff-only', 'topic')
    const handle = openSync(join(w.path, 'a'), 'r')
    try {
      expect(await cleanup.preview({ before, rules })).toEqual({ kept: 2, remove: [] })
    } finally {
      closeSync(handle)
    }
    expect(await cleanup.preview({ before, rules })).toEqual({
      kept: 1,
      remove: [{ project: 'repo', workspace: 'topic' }],
    })
    expect(existsSync(w.path)).toBe(true)
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    await cleanup.save({ before, rules })
    expect(cleanup.report().nextRunAt).toBe(Date.now() + 60000)
    vi.advanceTimersByTime(60000)
    expect(cleanup.report().running).toBe(true)
    const running = cleanup.run()
    expect(cleanup.run()).toBe(running)
    await running
    expect(existsSync(w.path)).toBe(false)
    expect(await projectGit(main, 'rev-parse', 'topic')).toBe(await projectGit(main, 'rev-parse', 'main'))
    expect(context.removed).toHaveBeenCalledWith(w.id)
    const freed = cleanup.report().runs[0]?.freedBytes
    if (process.platform === 'win32') expect(freed).toBeGreaterThanOrEqual(0)
    else expect(freed).toBeGreaterThan(0)
    expect(cleanup.report()).toMatchObject({
      running: false,
      nextRunAt: Date.now() + 3600000,
      runs: [{ trigger: 'settings', counts: { removed: 1, kept: 1, failed: 0 } }],
    })
    await cleanup.stop()
    const restarted = new LocalCleanup(store, projects, context)
    restarted.start()
    expect(restarted.report()).toMatchObject({ nextRunAt: Date.now() + 60000, runs: cleanup.report().runs })
    await restarted.stop()
  },
  process.platform === 'win32' ? 90000 : 20000,
)

test(
  'custom archive unregisters an idle checkout without removing files, off and inherit follow their scopes',
  async () => {
    const { create, cleanup, before, id, projects } = await fixture()
    const w = await create('topic')
    const rules = { ...before, inactive: { ...before.inactive, enabled: true, afterDays: 1 } }
    const project = { id, before: null, mode: 'custom' as const }
    expect((await cleanup.preview({ before, rules, project })).remove).toEqual([])
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 2 * 86400000)
    await cleanup.save({ before, rules, project: { ...project, mode: 'off' } })
    expect((await cleanup.preview({ before, rules })).remove).toEqual([])
    expect(await cleanup.preview({ before, rules })).not.toHaveProperty('archive')
    const custom = { ...project, before: { mode: 'off' as const } }
    expect(await cleanup.preview({ before, rules, project: custom })).toEqual({
      remove: [],
      kept: 1,
      archive: [{ project: 'repo', workspace: 'topic' }],
    })
    await cleanup.save({ before, rules, project: custom })
    await cleanup.run()
    expect(cleanup.report().runs[0]?.counts.archived).toBe(1)
    expect(existsSync(join(w.path, 'a'))).toBe(true)
    expect((await projects.list()).worktrees).toHaveLength(1)
    await cleanup.save({ before, rules: before, project: { id, before: { mode: 'custom', rules }, mode: 'inherit' } })
    expect(cleanup.report().nextRunAt).toBeNull()
  },
  process.platform === 'win32' ? 90000 : 20000,
)

test(
  'unchanged cleanup always protects ignored data, tracked edits, pins, locks, external checkouts, leases and chats',
  async () => {
    const { dir, main, create, cleanup, before, projects, busy, store } = await fixture()
    const ignored = await create('ignored')
    writeFileSync(join(ignored.path, '.env'), 'private')
    writeFileSync(join((await create('edited')).path, 'a'), 'draft')
    projects.pin((await create('pinned')).id, true)
    const locked = await create('locked')
    await projectGit(main, 'worktree', 'lock', locked.path)
    const external = join(dir, 'other')
    await projectGit(main, 'worktree', 'add', '-b', 'other', external)
    await projects.register(external)
    busy.add((await create('busy')).id)
    const lease = new WorktreeLease(store, { hostId: 'host', worktreeId: (await create('leased')).id })
    await create('production')
    const rules = { ...before, unchanged: { enabled: true, afterDays: 1 }, keepWhen: 'uncommitted' as const }
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 2 * 86400000)
    expect(await cleanup.preview({ before, rules })).toEqual({ kept: 9, remove: [] })
    await cleanup.save({ before, rules })
    await cleanup.run()
    expect(cleanup.report().runs[0]?.counts).toEqual({ kept: 9, removed: 0, failed: 0, archived: 0 })
    expect(existsSync(join(ignored.path, '.env'))).toBe(true)
    lease.release()
  },
  process.platform === 'win32' ? 90000 : 30000,
)

test(
  'a new session during the final check vetoes a released worker, and shutdown cancels pending work',
  async () => {
    const { create, cleanup, before, store, context } = await fixture()
    const w = await create('worker')
    store.setSetting(isolatedKey(context.host, w.id), true)
    const rules = { ...before, orchestrationWorkers: { enabled: true } }
    expect((await cleanup.preview({ before, rules })).remove).toHaveLength(1)
    await cleanup.save({ before, rules })
    let checks = 0
    context.occupied = async () => (++checks === 3 ? new Set([w.id]) : new Set())
    await cleanup.run()
    expect(checks).toBe(3)
    expect(cleanup.report().runs[0]?.counts.kept).toBe(2)
    const waiting = Promise.withResolvers<Set<string>>()
    const reached = Promise.withResolvers<void>()
    context.occupied = () => {
      reached.resolve()
      return waiting.promise
    }
    const running = cleanup.run()
    await reached.promise
    const stopped = cleanup.stop()
    waiting.resolve(new Set())
    await Promise.all([running, stopped])
    expect(existsSync(w.path)).toBe(true)
    expect(cleanup.report()).toMatchObject({ running: false, nextRunAt: null })
  },
  process.platform === 'win32' ? 90000 : 20000,
)

test(
  'only a completed workflow on its own bot checkout qualifies, and a late ignored file still prevents removal',
  async () => {
    const { create, cleanup, before, store, context } = await fixture()
    const tree = await create('automation')
    const space = { hostId: context.host, worktreeId: tree.id }
    const run = {
      id: 'run',
      space,
      workflowId: 'flow',
      number: 1,
      trigger: 'manual',
      ticketId: null,
      steps: {},
      startedAt: Date.now(),
    }
    context.runs = () => [{ ...run, status: 'done' }]
    const rules = { ...before, automationRuns: { enabled: true } }
    expect((await cleanup.preview({ before, rules })).remove).toEqual([])
    const { emptyChannels } = await import('@pitter/protocol')
    const data = emptyChannels()
    data.runs.push({
      id: 'bot',
      memberId: 'worker',
      state: 'done',
      origin: 'user',
      messageId: 'message',
      ref: space,
      creation: { hostId: context.host, ...tree.created! },
      flow: { id: 'flow', name: 'Flow', runId: run.id, number: 1, posted: 0, step: 'done' },
    })
    store.setSetting('pitter.channels.v1', data)
    context.runs = () => [{ ...run, status: 'running' }]
    expect((await cleanup.preview({ before, rules })).remove).toEqual([])
    context.runs = () => [{ ...run, status: 'done' }]
    expect((await cleanup.preview({ before, rules })).remove).toHaveLength(1)
    await cleanup.save({ before, rules })
    let count = 0
    context.occupied = async () => {
      if (++count === 3) writeFileSync(join(tree.path, '.env'), 'keep')
      return new Set()
    }
    await cleanup.run()
    expect(existsSync(join(tree.path, '.env'))).toBe(true)
    expect(cleanup.report().runs[0]?.counts.kept).toBe(2)
  },
  process.platform === 'win32' ? 90000 : 20000,
)
