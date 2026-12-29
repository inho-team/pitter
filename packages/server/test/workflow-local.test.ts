import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import type { ProviderTurn } from '../src/agents/local-provider.js'
import { LocalSessions } from '../src/agents/local-session.js'
import { workflowAgentPort } from '../src/app/workflow-agent-port.js'
import { EngineRouter } from '../src/hosts/engine-router.js'
import { LocalProjects } from '../src/projects/local-projects.js'
import { tempStore } from './temp-store.js'
import { e, member, n, rig, team } from './workflow-engine-rig.js'

async function local() {
  const store = tempStore()
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'scheduled-')))
  const projects = new LocalProjects(store, () => {})
  const { worktree } = await projects.register(root)
  const ref = { hostId: 'h', worktreeId: worktree }
  const run = vi.fn(async (turn: ProviderTurn) => {
    turn.connected(turn.sessionId)
    turn.started('turn-' + turn.text)
    turn.item({ kind: 'assistant', id: 'answer', revision: 1, text: 'Completed ' + turn.text })
  })
  const sessions = new LocalSessions({
    store,
    providers: [{ id: 'claude', available: async () => true, run }],
    resolve: (_, id) => projects.root(id),
  })
  onTestFinished(() => {
    sessions.dispose()
    rmSync(root, { recursive: true, force: true })
  })
  const connection = vi.fn(() => {
    throw new Error('Unexpected remote connection')
  })
  const watcher = {
    find: (host: string, id: string) => sessions.list(host).find((s) => s.sessionId === id),
    available: () => ['claude'],
  }
  const router = new EngineRouter(
    { summaries: () => [], capabilities: () => [] },
    watcher,
    () => ({ alert80: false, handoff: true, stopAt50: true }),
    () => {},
    () => {},
  )
  const agents = workflowAgentPort(
    { createAgentSession: vi.fn(), readAgent: vi.fn() },
    { localSessions: sessions, localProjects: () => projects, connection, router },
    { send: vi.fn(), setFence: vi.fn() },
    { addWork: vi.fn() },
    watcher,
  )
  return { ref, agents, run, sessions, connection, root, router }
}

test.each([{ daily: '09:00' }, { everyMinutes: 1 }])(
  'replayed tick sends each scheduled step once, even when idle arrives before dispatch returns (%j)',
  async (config) => {
    const { ref, agents, run, sessions, connection, root } = await local()
    const r = rig({ agents, teams: [team({ defaultSpace: ref })] })
    r.add(
      [
        n('a', 'trigger.schedule', config),
        n('b', 'agent.assign', { who: 'm1', instructions: 'first' }),
        n('c', 'agent.assign', { who: 'm1', instructions: 'second' }),
      ],
      [e('a', 'b'), e('b', 'c')],
    )
    const at = new Date(2026, 11, 19, 9, 0, 5).getTime()
    r.engine.tick(at - 60_000)
    r.engine.tick(at)
    r.engine.tick(at)
    await vi.waitFor(() => expect(r.runs()[0]?.status).toBe('done'))
    r.engine.tick(at)
    expect(r.runs()).toHaveLength(1)
    expect(run.mock.calls.map(([t]) => t.text)).toEqual([expect.stringContaining('first'), 'second'])
    expect(run.mock.calls.map(([t]) => t.cwd)).toEqual([root, root])
    const chats = sessions.list('h')
    expect(chats).toHaveLength(1)
    expect(sessions.snapshot('h', chats[0]!.sessionId).items.filter((item) => item.kind === 'assistant')).toHaveLength(
      2,
    )
    expect(connection).not.toHaveBeenCalled()
  },
)

test('a repeated ticket request uses the original answer and an unapproved project cannot launch', async () => {
  const { agents, ref, run, connection } = await local()
  const send = () => agents.dispatch(member('m1'), ref, 'original', undefined, 'ticket-1')
  const first = await send()
  expect(await agents.result!('h', 'ticket-1', 5000)).toContain('original')
  expect(await send()).toEqual(first)
  await expect(
    agents.dispatch(member('m1'), { ...ref, worktreeId: 'unknown' }, 'other', undefined, 'ticket-2'),
  ).rejects.toThrow()
  await expect(
    agents.dispatch(member('m1'), { ...ref, worktreeId: 'bot::private' }, 'other', undefined, 'ticket-3'),
  ).rejects.toThrow('Choose a project folder.')
  expect(run).toHaveBeenCalledOnce()
  expect(connection).not.toHaveBeenCalled()
})

test('a failed turn cannot complete a workflow from an idle notification or resend on the next tick', async () => {
  const { ref, agents, run, connection } = await local()
  run.mockImplementationOnce(async (turn) => {
    turn.connected(turn.sessionId)
    turn.started('failed')
    throw new Error('Interrupted')
  })
  const r = rig({ agents, teams: [team({ defaultSpace: ref })] })
  r.add(
    [
      n('start', 'trigger.schedule', { daily: '09:00' }),
      n('task', 'agent.assign', { who: 'm1', instructions: 'do work' }),
    ],
    [e('start', 'task')],
  )
  const at = new Date(2026, 11, 19, 9).getTime()
  r.engine.tick(at)
  await vi.waitFor(() => expect(r.runs()[0]?.status).toBe('failed'))
  r.engine.onAgents()
  r.engine.tick(at)
  expect(r.runs()).toHaveLength(1)
  expect(run).toHaveBeenCalledOnce()
  expect(connection).not.toHaveBeenCalled()
})

test('a weekly usage hold stops both new local runs and follow-ups', async () => {
  const { agents, ref, run, router } = await local()
  const m = member('m1')
  const open = await agents.dispatch(m, ref, 'initial', undefined, 'run-1')
  await agents.result!('h', 'run-1', 5000)
  expect((await agents.read!('h', open.sessionId)).at(-1)).toMatchObject({ kind: 'message', role: 'assistant' })
  router.set('h', [
    { engine: 'claude', status: 'ok', updatedAt: Date.now(), windows: [{ kind: 'weekly', usedPercent: 55 }] },
  ])
  await expect(agents.dispatch(m, ref, 'continue', open, 'run-2')).rejects.toThrow(/weekly/)
  await expect(agents.dispatch(m, ref, 'new', undefined, 'run-3')).rejects.toThrow(/weekly/)
  expect(run).toHaveBeenCalledOnce()
})
