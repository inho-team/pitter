import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it, vi, onTestFinished } from 'vitest'
import type { AgentItem, AgentServerMessage } from '@pitter/protocol'
import { LocalSessions } from '../src/agents/local-session.js'
import type { ProviderTurn } from '../src/agents/local-provider.js'
import { openStore } from '../src/storage/store.js'

const create = {
  v: 1,
  type: 'agent.create',
  hostId: 'host',
  worktreeId: 'project',
  agent: 'fixture',
  reqId: 'create',
  text: 'hello',
  permissionMode: 'ask',
} as const
const target = (sessionId: string) => ({ v: 1 as const, hostId: 'host', sessionId })
const send = (id: string) => ({ ...target(id), type: 'agent.send' as const, text: 'continue', reqId: 'send' })
const approval: AgentItem = {
  kind: 'approval',
  id: 'write',
  revision: 3,
  approval: {
    state: 'pending',
    title: 'Write a file?',
    options: [
      { id: 'accept', label: 'Allow', intent: 'allow_once' },
      { id: 'decline', label: 'Deny', intent: 'reject_once' },
      { id: 'always', label: 'Always', intent: 'allow_session' },
    ],
  },
}
function fixture(run: (turn: ProviderTurn) => Promise<void>) {
  const root = mkdtempSync(join(tmpdir(), 'chat-test-'))
  const resolve = vi.fn((_hostId: string, _worktreeId: string) => root)
  const provider = { id: 'fixture', available: vi.fn(async () => true), run: vi.fn(run) }
  let store = openStore(root)
  const open = () => new LocalSessions({ store, resolve, providers: [provider] })
  let owner = open()
  onTestFinished(() => {
    owner.dispose()
    store.close()
    rmSync(root, { recursive: true, force: true })
  })
  return {
    owner,
    provider,
    resolve,
    root,
    restart() {
      owner.dispose()
      store.close()
      store = openStore(root)
      owner = open()
      return owner
    },
  }
}
function begin(t: ProviderTurn, turn = 'one') {
  t.connected('original')
  t.started(turn)
}
function answer(t: ProviderTurn, revision: number, text: string) {
  t.item({ id: 'assistant', kind: 'assistant', revision, text })
}
it('commits one local submission even on competing sockets and resumes the same chat after restart', async () => {
  const { owner, provider, restart, resolve, root } = fixture(async (t) => {
    begin(t, t.providerId ? 'two' : 'one')
    answer(t, 1, 'early')
    answer(t, 2, 'complete')
    answer(t, 2, 'replay')
    answer(t, 1, 'late')
    t.usage({ input: 12, output: 4 })
  })
  const events: AgentServerMessage[] = []
  owner.subscribe((e) => events.push(e))
  const expand = vi.fn(() => 'instructions')
  const [id, again] = await Promise.all([
    owner.create(create, undefined, expand),
    owner.create(create, undefined, expand),
  ])
  expect(again).toBe(id)
  expect(expand).toHaveBeenCalledOnce()
  expect(provider.run).toHaveBeenCalledOnce()
  expect(provider.run.mock.calls[0]![0]).toMatchObject({ cwd: root, text: 'instructions' })
  expect(owner.list('host')).toMatchObject([
    { status: 'idle', lastMessage: 'complete', worktreeId: 'project', agent: 'fixture' },
  ])
  expect(events.at(-1)).toMatchObject({ working: false })
  expect(owner.snapshot('host', id).items).toMatchObject([
    { kind: 'user', text: 'hello', sequence: 1 },
    { kind: 'assistant', text: 'complete', sequence: 2 },
    { kind: 'turn', label: 'completed', sequence: 3 },
  ])
  const next = restart()
  expect(await next.create(create)).toBe(id)
  await expect(next.create({ ...create, text: 'conflict' })).rejects.toThrow()
  next.setOption({ ...target(id), type: 'agent.setOption', key: 'model', value: 'selected' })
  await next.send(send(id))
  await next.send(send(id))
  expect(provider.run).toHaveBeenCalledTimes(2)
  expect(provider.run.mock.calls[1]![0]).toMatchObject({ providerId: 'original', model: 'selected' })
  expect(resolve).toHaveBeenLastCalledWith('host', 'project')
  expect(next.snapshot('host', id).items.map((i) => i.sequence)).toEqual([1, 2, 3, 4, 5, 6])
  expect(next.list('other')).toEqual([])
  expect(() => next.snapshot('other', id)).toThrow()
  next.close({ ...target(id), type: 'agent.close' })
  expect(restart().list('host')).toEqual([])
})
it('denies once and fences duplicate, stale, and unsupported approvals', async () => {
  const decisions: string[] = []
  const { owner } = fixture(async (t) => {
    begin(t, t.providerId ? 'two' : 'one')
    decisions.push(await t.approve(approval))
  })
  const id = await owner.create(create)
  const pending = () => owner.snapshot('host', id).items.find((i) => i.approval?.state === 'pending')!
  const reply = {
    ...target(id),
    type: 'agent.approve' as const,
    itemId: pending().id,
    revision: 3,
    optionId: 'decline',
  }
  expect(owner.list('host')[0]!.status).toBe('attention')
  expect(() => owner.approve({ ...reply, revision: 2 })).toThrow()
  expect(() => owner.approve({ ...reply, optionId: 'always' })).toThrow()
  expect(() => owner.approve({ ...reply, hostId: 'other' })).toThrow()
  owner.approve(reply)
  expect(() => owner.approve(reply)).toThrow()
  await vi.waitFor(() => expect(owner.snapshot('host', id).working).toBe(false))
  expect(decisions).toEqual(['decline'])
  await owner.send(send(id))
  expect(() => owner.approve({ ...reply, optionId: 'accept' })).toThrow()
  owner.approve({ ...reply, itemId: pending().id, optionId: 'accept' })
  await vi.waitFor(() => expect(decisions).toEqual(['decline', 'accept']))
})
it('fences a crash after submission, marks pending work historical, and never retries', async () => {
  const { owner, restart, provider } = fixture(async (t) => {
    begin(t)
    t.item({ kind: 'tool', id: 'edit', revision: 1, tool: { name: 'Edit', state: 'running', input: 'file' } })
    await t.approve(approval)
  })
  const id = await owner.create(create)
  const next = restart()
  const snapshot = next.snapshot('host', id)
  expect(snapshot.working).toBe(false)
  expect(snapshot.items.filter((i) => i.kind === 'user')).toHaveLength(1)
  expect(snapshot.items[1]?.tool?.state).toBe('interrupted')
  expect(snapshot.items[2]).toMatchObject({ historical: true, approval: { state: 'resolved' } })
  expect(snapshot.items.at(-1)).toMatchObject({ kind: 'turn', label: 'failed' })
  await expect(next.create(create)).rejects.toThrow(/interrupted/)
  await expect(next.send(send(id))).rejects.toThrow(/interrupted/)
  expect(provider.run).toHaveBeenCalledOnce()
  expect(restart().snapshot('host', id)).toEqual(snapshot)
})
it('stops only the requested turn and permits a follow-up after confirmed interruption', async () => {
  const { owner, provider } = fixture(async (t) => {
    begin(t, t.providerId ? 'two' : 'one')
    if (!t.providerId)
      await new Promise((_resolve, reject) => t.signal.addEventListener('abort', () => reject(t.signal.reason)))
  })
  const id = await owner.create(create)
  const stop = { ...target(id), type: 'agent.stop' as const, turnId: 'one' }
  await expect(owner.send(send(id))).rejects.toThrow(/Wait/)
  expect(() => owner.stop({ ...stop, turnId: 'old' })).toThrow()
  owner.stop(stop)
  expect(() => owner.stop(stop)).toThrow()
  await vi.waitFor(() => expect(owner.snapshot('host', id).working).toBe(false))
  expect(owner.snapshot('host', id).items.at(-1)?.label).toBe('interrupted')
  await owner.send(send(id))
  expect(provider.run.mock.calls[1]![0].providerId).toBe('original')
})
it('checks permissions, credentials, approved roots and resume identity before sending', async () => {
  const submitted: string[] = []
  const { owner, provider, resolve, root } = fixture(async (t) => {
    t.connected(t.providerId ? 'replacement' : 'original')
    submitted.push(t.text)
    t.started('one')
  })
  await expect(owner.create({ ...create, permissionMode: 'full-access' })).rejects.toThrow()
  provider.available.mockResolvedValueOnce(false)
  await expect(owner.create(create)).rejects.toThrow(/not available/)
  expect(owner.list('host')).toEqual([])
  const id = await owner.create(create)
  expect(() =>
    owner.setOption({ ...target(id), type: 'agent.setOption', key: 'permissionMode', value: 'auto' }),
  ).toThrow()
  resolve.mockReturnValueOnce(join(root, 'other'))
  await expect(owner.send(send(id))).rejects.toThrow()
  await owner.send(send(id))
  expect(submitted).toEqual(['hello'])
  expect(owner.snapshot('host', id).items.at(-1)).toMatchObject({ kind: 'turn', label: 'failed' })
})
it('keeps provider errors private and blocks any retry after an uncertain send', async () => {
  const { owner, provider } = fixture(async (t) => {
    t.connected('original')
    throw new Error('private provider message')
  })
  const id = await owner.create(create)
  expect(JSON.stringify(owner.snapshot('host', id))).not.toContain('private provider message')
  await expect(owner.send(send(id))).rejects.toThrow(/interrupted/)
  expect(provider.run).toHaveBeenCalledOnce()
})
it('uses a private folder, consumes files once, and keeps image readback beside history', async () => {
  const done = Promise.withResolvers<void>()
  const { owner, provider, restart } = fixture(async (t) => {
    begin(t)
    await done.promise
  })
  const files = vi.fn(() => [
    { name: '../report.txt', bytes: Buffer.from('file') },
    { name: 'photo.png', bytes: Buffer.from('image') },
  ])
  const m = { ...create, files: ['first', 'second'] }
  const id = await owner.create(m, files)
  await owner.create(m, files)
  expect(files).toHaveBeenCalledOnce()
  const [image, file] = provider.run.mock.calls[0]![0].files
  expect(image!.image).toBe(true)
  expect(file!.name).toBe('report.txt')
  expect(readFileSync(file!.path, 'utf8')).toBe('file')
  if (process.platform !== 'win32') {
    expect(statSync(dirname(file!.path)).mode & 0o777).toBe(0o700)
    expect(statSync(file!.path).mode & 0o777).toBe(0o600)
  }
  done.resolve()
  await vi.waitFor(() => expect(existsSync(dirname(file!.path))).toBe(false))
  const next = restart()
  const item = next.snapshot('host', id).items[0]!
  expect(item).toMatchObject({ files: ['photo.png', 'report.txt'], images: 1 })
  expect(await next.image('host', id, item.id, 0)).toEqual({
    ok: true,
    mimeType: 'image/png',
    data: Buffer.from('image').toString('base64'),
  })
  expect(await next.image('other', id, item.id, 0)).toEqual({ ok: false })
})

it('does not bind two local chats to the same provider conversation', async () => {
  const submitted: string[] = []
  const { owner } = fixture(async (t) => {
    begin(t)
    submitted.push(t.text)
  })
  const original = await owner.create(create)
  const next = await owner.create({ ...create, reqId: 'different', worktreeId: 'elsewhere', text: 'private follow-up' })
  expect(next).not.toBe(original)
  expect(submitted).toEqual(['hello'])
  expect(owner.snapshot('host', next).items.at(-1)).toMatchObject({ kind: 'turn', label: 'failed' })
})

it('requires a new submission after opening failed before the provider received any text', async () => {
  const { owner, provider } = fixture(async (t) => begin(t))
  provider.run.mockRejectedValueOnce(new Error('credentials missing'))
  const id = await owner.create(create)
  expect(await owner.create(create)).toBe(id)
  expect(provider.run).toHaveBeenCalledOnce()
  expect(owner.snapshot('host', id).items.at(-2)?.text).toContain('sign-in')
  await owner.send(send(id))
  expect(provider.run).toHaveBeenCalledTimes(2)
  expect(owner.snapshot('host', id).items.at(-1)?.label).toBe('completed')
})
