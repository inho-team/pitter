import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { ProviderTurn } from '../src/agents/local-provider.js'
import { LocalSessions } from '../src/agents/local-session.js'
import { openStore } from '../src/storage/store.js'

const chat = { hostId: 'here', sessionId: 'ticket-91', worktreeId: 'project', agent: 'stub' }
const target = { hostId: chat.hostId, sessionId: chat.sessionId }
const send = (requestId: string) => ({ ...target, requestId, text: 'run ' + requestId })
const wait = (requestId: string, timeoutMs = 0) => ({ hostId: chat.hostId, requestId, timeoutMs })
const plain = (text: string) => text

function fixture(run: (turn: ProviderTurn) => Promise<void>) {
  const root = mkdtempSync(join(tmpdir(), 'automation-'))
  const provider = {
    id: 'stub',
    available: async () => true,
    run: vi.fn(run),
    models: async () => [{ id: 'm', label: 'Model', isDefault: true, efforts: [] }],
  }
  let store = openStore(root)
  const open = () =>
    new LocalSessions({ store, providers: [provider, { ...provider, id: 'other' }], resolve: () => root })
  let owner = open()
  onTestFinished(() => {
    owner.dispose()
    store.close()
    rmSync(root, { recursive: true, force: true })
  })
  return {
    owner,
    provider,
    restart() {
      owner.dispose()
      store.close()
      store = openStore(root)
      owner = open()
      return owner
    },
  }
}

function start(t: ProviderTurn) {
  t.connected(t.sessionId)
  t.started('turn-' + t.text)
}

it('reserves an idle chat without provider work and rejects incompatible or closed targets', async () => {
  const { owner, restart, provider } = fixture(async () => {})
  const [a, b] = await Promise.all([owner.ensureAutomation(chat), owner.ensureAutomation(chat)])
  expect(a).toEqual(b)
  expect(owner.list('here')).toEqual([a])
  expect(owner.snapshot('here', chat.sessionId)).toMatchObject({ working: false, items: [] })
  const next = restart()
  expect(await next.ensureAutomation(chat)).toEqual(a)
  for (const change of [
    { hostId: 'away' },
    { worktreeId: 'another' },
    { agent: 'other' },
    { model: 'm' },
    { sessionId: 'ticket-91.queue' },
  ]) {
    await expect(next.ensureAutomation({ ...chat, ...change })).rejects.toThrow()
  }
  next.close({ ...target, v: 1, type: 'agent.close' })
  await expect(next.ensureAutomation(chat)).rejects.toThrow()
  await expect(next.submitAutomation(send('one'))).rejects.toThrow()
  expect(provider.run).not.toHaveBeenCalled()
})

it('deduplicates races by host, preserves the exact queued response and rejects conflicting retries', async () => {
  const gate = Promise.withResolvers<void>()
  const { owner, provider, restart } = fixture(async (t) => {
    start(t)
    if (t.text === 'run one') await gate.promise
    t.item({ kind: 'assistant', id: 'same', revision: 1, text: t.text + ' reply' })
  })
  await owner.ensureAutomation(chat)
  const race = (id: string) => Promise.all([owner.submitAutomation(send(id)), owner.submitAutomation(send(id))])
  expect((await race('one')).map((r) => r.status)).toEqual(['submitted', 'submitted'])
  expect((await race('two')).map((r) => r.status)).toEqual(['queued', 'queued'])
  expect((await owner.waitAutomation(wait('one', 1))).status).toBe('turn_running')
  expect((await owner.waitAutomation(wait('two', 1))).status).toBe('queued')
  expect(provider.run).toHaveBeenCalledOnce()
  const other = { ...chat, sessionId: 'other' }
  await owner.ensureAutomation(other)
  await expect(owner.submitAutomation({ ...send('one'), sessionId: 'other' })).rejects.toThrow()
  await expect(owner.submitAutomation({ ...send('one'), text: 'conflict' })).rejects.toThrow()
  await expect(owner.waitAutomation({ ...wait('one'), hostId: 'away' })).rejects.toThrow()
  const result = owner.waitAutomation(wait('two', 5000))
  gate.resolve()
  expect(await result).toMatchObject({ status: 'done', turnId: 'turn-run two', text: 'run two reply' })
  await owner.send({ ...target, v: 1, type: 'agent.send', text: 'third' })
  const next = restart()
  expect((await next.submitAutomation(send('two'))).status).toBe('queued')
  expect(await next.waitAutomation(wait('one'))).toMatchObject({ status: 'done', text: 'run one reply' })
  expect(await next.waitAutomation(wait('two'))).toMatchObject({ status: 'done', text: 'run two reply' })
  expect(provider.run.mock.calls.map(([t]) => t.text)).toEqual(['run one', 'run two', 'third'])
})

it('keeps approval pending until restart and fences uncertain submissions', async () => {
  const { owner, restart, provider } = fixture(async (t) => {
    start(t)
    await t.approve({
      kind: 'approval',
      id: 'write',
      revision: 1,
      approval: { state: 'pending', title: 'Write?', options: [{ id: 'no', label: 'No', intent: 'reject_once' }] },
    })
  })
  await owner.ensureAutomation(chat)
  await owner.submitAutomation(send('one'))
  await owner.submitAutomation(send('two'))
  expect(await owner.waitAutomation(wait('one', 1))).toMatchObject({ status: 'turn_running', blockedOn: 'permission' })
  const next = restart()
  await next.submitAutomation(send('one'))
  expect(await next.waitAutomation(wait('one'))).toMatchObject({ status: 'uncertain' })
  expect(await next.waitAutomation(wait('two'))).toMatchObject({ status: 'queued' })
  await expect(next.submitAutomation(send('three'))).rejects.toThrow()
  expect(provider.run).toHaveBeenCalledOnce()
})

it('cancels displaced requests even when the edited message finishes successfully', async () => {
  const gate = Promise.withResolvers<void>()
  const { owner, restart, provider } = fixture(async (t) => {
    start(t)
    await gate.promise
  })
  await owner.ensureAutomation(chat)
  for (const id of ['one', 'two', 'three', 'four']) await owner.submitAutomation(send(id))
  const [edit, remove] = owner.snapshot('here', chat.sessionId).queue!.messages
  const result = owner.waitAutomation(wait('two', 5000))
  await owner.changeQueue(
    { ...target, action: { op: 'edit', messageId: edit!.id, version: edit!.version, text: 'changed' } },
    plain,
  )
  await owner.changeQueue({ ...target, action: { op: 'remove', messageId: remove!.id } }, plain)
  expect((await result).status).toBe('canceled')
  gate.resolve()
  expect((await owner.waitAutomation(wait('four', 5000))).status).toBe('done')
  const next = restart()
  expect((await next.waitAutomation(wait('two'))).status).toBe('canceled')
  expect((await next.waitAutomation(wait('three'))).status).toBe('canceled')
  expect(provider.run.mock.calls.map(([t]) => t.text)).toEqual(['run one', 'changed', 'run four'])
})

it('distinguishes provider failure, stop and close', async () => {
  const { owner, restart } = fixture(async (t) => {
    if (t.text === 'run fail') throw new Error('unavailable')
    start(t)
    await new Promise<void>((resolve) => t.signal.addEventListener('abort', () => resolve()))
  })
  await owner.ensureAutomation(chat)
  for (const id of ['fail', 'stop', 'queued']) await owner.submitAutomation(send(id))
  owner.stop({ ...target, v: 1, type: 'agent.stop' })
  expect((await owner.waitAutomation(wait('stop', 5000))).status).toBe('canceled')
  owner.close({ ...target, v: 1, type: 'agent.close' })
  const next = restart()
  expect((await next.waitAutomation(wait('fail'))).status).toBe('failed')
  expect((await next.waitAutomation(wait('queued'))).status).toBe('canceled')
})

it('holds automation before dispatch and keeps one receipt through timeout, cancel and restart', async () => {
  const { owner, provider, restart } = fixture(async (turn) => start(turn))
  await owner.ensureAutomation(chat)
  owner.slots.change(chat.hostId, { op: 'configure', limit: 0 })
  const request = send('urgent')
  await Promise.all([owner.submitAutomation(request), owner.submitAutomation(request)])
  const status = () => owner.slots.status(chat.hostId)
  expect(status().queue).toHaveLength(1)
  expect(await owner.waitAutomation(wait('urgent', 1))).toMatchObject({ status: 'queued' })
  const id = status().queue[0]!.id
  expect(owner.slots.change('here', { op: 'urgent', id })).toBe(false)
  expect(owner.slots.change('here', { op: 'cancel', id })).toBe(true)
  expect(owner.slots.change('here', { op: 'cancel', id })).toBe(false)
  await vi.waitFor(async () => expect((await owner.waitAutomation(wait('urgent'))).status).toBe('canceled'))
  const next = restart()
  await next.submitAutomation(request)
  expect(next.slots.status('here').limit).toBe(0)
  expect(next.slots.status('here').queue).toEqual([])
  expect(provider.run).not.toHaveBeenCalled()
})
