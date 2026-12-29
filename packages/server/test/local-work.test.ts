import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { ProviderTurn } from '../src/agents/local-provider.js'
import { LocalSessions } from '../src/agents/local-session.js'
import { localWork } from '../src/agents/local-work.js'
import { LocalProjects } from '../src/projects/local-projects.js'
import { openStore } from '../src/storage/store.js'

const id = 'worker'
const message = (requestId: string) => ({ id, text: 'ask ' + requestId, requestId })
const wait = (requestId: string, timeoutMs = 0) => ({ requestId, timeoutMs })

async function fixture(run: (turn: ProviderTurn) => Promise<void>) {
  const root = mkdtempSync(join(tmpdir(), 'work-test-'))
  const store = openStore(root)
  const projects = new LocalProjects(store, () => {})
  const provider = {
    id: 'fixture',
    available: async () => true,
    models: async () => [{ id: 'default', label: 'Default', isDefault: true, efforts: [] }],
    run: vi.fn(run),
  }
  const localProjects = (id: string) => (id === 'local' ? projects : undefined)
  const open = () =>
    new LocalSessions({ store, providers: [provider], resolve: (host, tree) => localProjects(host)!.root(tree) })
  const hosts = { localSessions: open(), localProjects }
  onTestFinished(() => {
    hosts.localSessions.dispose()
    store.close()
    rmSync(root, { recursive: true, force: true })
  })
  const { worktree } = await projects.register(root)
  const chat = { sessionId: id, worktreeId: worktree, agent: 'fixture' }
  return {
    hosts,
    provider,
    chat,
    work: localWork(hosts, 'local')!,
    restart() {
      hosts.localSessions.dispose()
      hosts.localSessions = open()
      return localWork(hosts, 'local')!
    },
  }
}

it('requires a local host, registered folder and ask mode, without sending during reservation', async () => {
  const { work, hosts, chat, provider } = await fixture(async () => {})
  const remote = {
    connection: () => {
      throw new Error('unexpected')
    },
  }
  expect(localWork(remote, 'local')).toBeUndefined()
  expect(localWork(hosts, 'remote')).toBeUndefined()
  expect(await work.listAgents()).toEqual(['fixture'])
  expect(await work.models('fixture')).toMatchObject([{ id: 'default' }])
  await expect(work.createEmptyAgentSession({ ...chat, permissionMode: 'auto' })).rejects.toThrow()
  await expect(work.createEmptyAgentSession({ ...chat, worktreeId: 'missing' })).rejects.toThrow()
  await work.createEmptyAgentSession({ ...chat, permissionMode: 'ask', model: 'default' })
  expect(await work.agentRoot(id)).toBe(id)
  expect(await work.agentPlaces(id)).toBe(1)
  expect(provider.run).not.toHaveBeenCalled()
  await work.closeAgentSession(id)
  expect(await work.agentPlaces(id)).toBe(0)
  await expect(work.sendToAgent(message('closed'))).rejects.toThrow()
})

it('reads the exact internal result across a newer reply and a restart', async () => {
  const { work, chat, restart, provider } = await fixture(async (t) => {
    t.connected('session')
    t.started(t.text)
    t.item({ kind: 'assistant', id: 'reply', revision: 1, text: 'answer to ' + t.text })
  })
  await work.createEmptyAgentSession(chat)
  expect(await work.waitForAgent(wait('one'))).toEqual({ status: 'unproven', reason: 'receipt_unavailable' })
  expect(await work.sendToAgent(message('one'))).toEqual({ delivery: 'submitted', sessionId: id })
  await work.sendToAgent(message('two'))
  const next = restart()
  await next.sendToAgent(message('one'))
  expect(provider.run).toHaveBeenCalledTimes(2)
  expect(await next.waitForAgent(wait('one'))).toEqual({
    status: 'done',
    sessionId: id,
    outcome: 'success',
    shared: false,
    answer: 'answer to ask one',
  })
  expect(await next.readAgent({ id, limit: 2 })).toEqual({
    kind: 'chat',
    limited: true,
    entries: [
      { kind: 'message', role: 'user', text: 'ask two', shortened: false },
      { kind: 'message', role: 'assistant', text: 'answer to ask two', shortened: false },
    ],
  })
})

it('returns approval and queue load without reporting success after interruption', async () => {
  const { work, chat, restart } = await fixture(async (t) => {
    t.connected('provider')
    t.started('turn')
    await t.approve({
      kind: 'approval',
      id: 'ask',
      revision: 1,
      approval: { title: 'Write?', state: 'pending', options: [{ id: 'no', label: 'No', intent: 'reject_once' }] },
    })
  })
  await work.createEmptyAgentSession(chat)
  await work.sendToAgent(message('one'))
  expect((await work.sendToAgent(message('two'))).delivery).toBe('queued')
  expect(await work.agentLoad(id)).toEqual({ working: true, asks: 1, queued: 1, background: 0 })
  expect(await work.waitForAgent(wait('one'))).toEqual({
    status: 'timed_out',
    stage: 'turn_running',
    sessionId: id,
    blockedOn: 'permission',
  })
  expect(await work.waitForAgent(wait('two'))).toEqual({ status: 'timed_out', stage: 'queued', sessionId: id })
  expect((await work.readAgent({ id, limit: 1 })).entries).toMatchObject([{ kind: 'approval', pending: true }])
  const next = restart()
  expect(await next.waitForAgent(wait('one'))).toEqual({ status: 'unproven', reason: 'turn_outcome_unknown' })
})

it('distinguishes cancellation from a provider failure', async () => {
  const { work, chat } = await fixture(async (t) => {
    if (t.text === 'ask fail') throw new Error('failed')
    t.connected('provider')
    t.started('turn')
    await new Promise<void>((resolve) => t.signal.addEventListener('abort', () => resolve()))
  })
  await work.createEmptyAgentSession(chat)
  await work.sendToAgent(message('fail'))
  expect(await work.waitForAgent(wait('fail', 5000))).toMatchObject({ status: 'done', outcome: 'failure' })
  expect((await work.readAgent({ id, limit: 1 })).entries).toMatchObject([{ kind: 'error' }])
  await work.sendToAgent(message('stop'))
  await work.stopAgent(id)
  expect(await work.waitForAgent(wait('stop', 5000))).toMatchObject({ status: 'done', outcome: 'cancellation' })
})

it('checks the selected agent against the host usage policy before admission', async () => {
  const { hosts, chat, provider } = await fixture(async () => {})
  const check = vi.fn(() => {
    throw new Error('usage limit')
  })
  const work = localWork({ ...hosts, router: { check } }, 'local')!
  await work.createEmptyAgentSession(chat)
  await expect(work.sendToAgent(message('one'))).rejects.toThrow('usage limit')
  expect(check).toHaveBeenCalledWith('local', id, 'fixture')
  expect(provider.run).not.toHaveBeenCalled()
  expect((await work.waitForAgent(wait('one'))).status).toBe('unproven')
})
