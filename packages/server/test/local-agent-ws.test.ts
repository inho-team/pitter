import { AgentUsage } from '../src/hosts/agent-usage.js'
import { openStore } from '../src/storage/store.js'
import { basename } from 'node:path'
import { mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import type { TreeRepo } from '@pitter/protocol'
import type { LocalProvider, ProviderTurn } from '../src/agents/local-provider.js'
import { screen, startTestServer } from './helpers.js'

test('only the local screen can rescan installed agents without reconnecting', async () => {
  let installed = false
  const { server, auth } = await startTestServer(
    {},
    {
      orcaEnabled: false,
      localProviders: [{ id: 'codex', available: async () => installed, run: vi.fn() }],
    },
  )
  try {
    const desk = await screen(server.url)
    await vi.waitFor(() => expect(desk.ofType('agents.changed').at(-1)?.available).toEqual([]))
    const id = desk.ofType('hosts.changed').at(-1)!.hosts[0]!.id
    const scan = (host: string, headers: Record<string, string>) =>
      fetch(server.url + '/api/v1/hosts/' + host + '/recheck-agents', { method: 'POST', headers })
    installed = true
    expect((await scan(id, {})).ok).toBe(false)
    expect((await scan('missing', auth)).status).toBe(404)
    expect((await scan(id, auth)).ok).toBe(true)
    await vi.waitFor(() => expect(desk.ofType('agents.changed').at(-1)?.available).toEqual(['codex']))
  } finally {
    await server.close()
  }
})

async function connect(dataDir: string, run: LocalProvider['run']) {
  const fallback = vi.fn(() => {
    throw new Error('Unexpected legacy request')
  })
  const localProviders = [
    { id: 'codex', available: async () => true, run },
    { id: 'offline', available: async () => false, run },
  ]
  const { server, auth, logs } = await startTestServer(
    {
      listAgents: fallback,
      listOpenAgents: fallback,
      openAgentStream: fallback,
      createAgentSession: fallback,
      sendAgentMessage: fallback,
      notificationTail: fallback,
    },
    { dataDir, orcaEnabled: false, localProviders },
  )
  const desk = await screen(server.url)
  await vi.waitFor(() => expect(desk.ofType('agents.changed').at(-1)?.available).toEqual(['codex']))
  const host = desk.ofType('hosts.changed').at(-1)!.hosts[0]!
  expect(host.localChat).toBe(true)
  const base = server.url + '/api/v1/hosts/' + host.id
  async function close() {
    await server.close()
    expect(fallback).not.toHaveBeenCalled()
    expect(logs.join('\n')).not.toContain('Orca connections are disabled.')
  }
  return { desk, base, hostId: host.id, server, auth, close }
}

test('a local project chat keeps its image, approval and session across screens and a restart', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'pitter-ws-'))
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'project with spaces-')))
  const calls: { cwd: string; text: string; resume?: string; file?: string }[] = []
  const run = async (turn: ProviderTurn) => {
    const file = turn.files[0]
    calls.push({
      cwd: turn.cwd,
      text: turn.text,
      resume: turn.providerId,
      file: file && readFileSync(file.path, 'utf8'),
    })
    turn.connected('thread')
    turn.started('turn-' + calls.length)
    if (!turn.providerId) {
      const answer = await turn.approve({
        kind: 'approval',
        id: 'write',
        revision: 1,
        approval: {
          state: 'pending',
          title: 'Write a file?',
          options: [{ id: 'deny', label: 'Deny', intent: 'reject_once' }],
        },
      })
      turn.usage({ input: 8, output: 4 })
      turn.item({ kind: 'assistant', id: 'reply', revision: 1, text: answer })
    } else {
      await new Promise<void>((_, reject) => turn.signal.addEventListener('abort', () => reject(turn.signal.reason)))
    }
  }
  const { desk, base, hostId, server, auth, close } = await connect(dataDir, run)
  const ref = { hostId, sessionId: '' }
  try {
    await server.openLocalProject!(root)
    const tree = (await (await fetch(base + '/tree', { headers: auth })).json()) as TreeRepo[]
    const worktreeId = tree[0]!.worktrees[0]!.id
    const { id } = (await (
      await fetch(server.url + '/api/v1/files?name=test.png', { method: 'POST', headers: auth, body: 'sample' })
    ).json()) as { id: string }
    const create = { type: 'agent.create', reqId: 'first', hostId, worktreeId, agent: 'codex', text: 'read' } as const
    desk.send({ ...create, files: [id], permissionMode: 'full-access' })
    await vi.waitFor(() => expect(desk.ofType('error')[0]?.reqId).toBe('first'))
    expect(calls).toHaveLength(0)
    const other = await screen(server.url)
    other.send({ type: 'asks.watch', on: true })
    desk.send({ ...create, files: [id] })
    desk.send({ ...create, files: [id] })
    await vi.waitFor(() => expect(desk.ofType('agent.created')).toHaveLength(2))
    ref.sessionId = desk.ofType('agent.created')[0]!.sessionId
    expect(desk.ofType('agent.created')[1]?.sessionId).toBe(ref.sessionId)
    expect(calls).toEqual([{ cwd: root, text: 'read', file: 'sample' }])
    desk.send({ type: 'agent.attach', ...ref, reqId: 'open' })
    await vi.waitFor(() => expect(desk.ofType('agent.snapshot')).toHaveLength(1))
    const first = desk.ofType('agent.snapshot')[0]!.items[0]!
    const image = new URLSearchParams({ session: ref.sessionId, item: first.id, index: '0' })
    expect(await (await fetch(base + '/chat-image?' + image, { headers: auth })).json()).toEqual({
      ok: true,
      mimeType: 'image/png',
      data: Buffer.from('sample').toString('base64'),
    })
    await vi.waitFor(() => expect(other.ofType('asks.changed').at(-1)?.asks).toHaveLength(1))
    const { item } = other.ofType('asks.changed').at(-1)!.asks[0]!
    other.send({
      type: 'agent.approve',
      ...ref,
      reqId: 'decision',
      itemId: item.id,
      revision: item.revision,
      optionId: 'deny',
    })
    await vi.waitFor(() => expect(desk.ofType('agent.items').at(-1)?.working).toBe(false))
    expect(desk.ofType('agent.items').flatMap((e) => e.items)).toContainEqual(
      expect.objectContaining({ kind: 'assistant', text: 'deny' }),
    )
    expect(desk.ofType('agents.changed').at(-1)?.sessions[0]?.status).toBe('idle')
  } finally {
    await close()
  }
  const next = await connect(dataDir, run)
  try {
    const client = next.desk
    expect(client.ofType('agents.changed').at(-1)?.sessions).toMatchObject([ref])
    client.send({ type: 'agent.attach', ...ref, reqId: 'reopen' })
    await vi.waitFor(() =>
      expect(client.ofType('agent.snapshot')[0]?.items).toContainEqual(
        expect.objectContaining({ kind: 'assistant', text: 'deny' }),
      ),
    )
    client.send({ type: 'agent.send', ...ref, reqId: 'second', text: 'continue' })
    await vi.waitFor(() => expect(client.ofType('agent.done')[0]?.reqId).toBe('second'))
    expect(calls[1]).toMatchObject({ cwd: root, resume: 'thread', text: 'continue' })
    client.send({ type: 'agent.stop', ...ref, turnId: 'turn-2', reqId: 'cancel' })
    await vi.waitFor(() => expect(client.ofType('agent.items').at(-1)?.working).toBe(false))
    client.send({ type: 'agent.close', ...ref })
    await vi.waitFor(() => expect(client.ofType('agents.changed').at(-1)?.sessions).toEqual([]))
    expect(client.ofType('agent.ended')).toHaveLength(1)
    expect(client.ofType('error')).toEqual([])
  } finally {
    await next.close()
  }
  const store = openStore(dataDir)
  try {
    const report = new AgentUsage(store, vi.fn()).report()
    expect(report).toMatchObject({
      attempts: 2,
      providerTokens: 12,
      missingTokenCounts: 1,
      groups: [{ project: basename(root), bot: null, canceled: 1, unknown: 0 }],
    })
    expect(JSON.stringify(report)).not.toContain(root)
  } finally {
    store.close()
  }
}, 20000)

test('edits a queued message once across duplicate sends and resumes the same chat', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'queue-ws-'))
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'queue-project-')))
  const first = Promise.withResolvers<void>()
  const calls: string[] = []
  const { desk, base, hostId, server, auth, close } = await connect(dir, async (t) => {
    calls.push(t.text)
    t.connected(t.providerId ?? 'same')
    t.started('turn-' + calls.length)
    if (!t.providerId) await first.promise
  })
  try {
    await server.openLocalProject!(root)
    const tree = (await (await fetch(base + '/tree', { headers: auth })).json()) as TreeRepo[]
    desk.send({
      type: 'agent.create',
      reqId: 'start',
      hostId,
      worktreeId: tree[0]!.worktrees[0]!.id,
      agent: 'codex',
      text: 'first',
    })
    await vi.waitFor(() => expect(desk.ofType('agent.created')).toHaveLength(1))
    const ref = { hostId, sessionId: desk.ofType('agent.created')[0]!.sessionId }
    desk.send({ type: 'agent.attach', ...ref, reqId: 'attach' })
    await vi.waitFor(() => expect(desk.ofType('agent.snapshot')).toHaveLength(1))
    const msg = { type: 'agent.send', ...ref, reqId: 'duplicate', text: 'second' } as const
    desk.send(msg)
    desk.send(msg)
    await vi.waitFor(() => expect(desk.ofType('agent.done')).toHaveLength(2))
    const queued = desk.ofType('agent.items').at(-1)?.queue?.messages
    expect(queued).toHaveLength(1)
    const { id, version } = queued![0]!
    desk.send({
      type: 'agent.queue',
      ...ref,
      reqId: 'edit',
      action: { op: 'edit', messageId: id, version: version!, text: 'revised' },
    })
    await vi.waitFor(() => expect(desk.ofType('agent.done').at(-1)?.reqId).toBe('edit'))
    first.resolve()
    await vi.waitFor(() => expect(calls).toEqual(['first', 'revised']))
    expect(desk.ofType('error')).toEqual([])
  } finally {
    first.resolve()
    await close()
  }
}, 20000)

test('a reconnect recovers the second chat after queued turns release the folder', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lease-ws-'))
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'lease-project-')))
  const first = Promise.withResolvers<void>()
  const second = Promise.withResolvers<void>()
  const third = Promise.withResolvers<void>()
  const calls: string[] = []
  const { desk, base, hostId, server, auth, close } = await connect(dir, async (t) => {
    calls.push(t.text)
    t.connected(t.providerId ?? 'thread-' + calls.length)
    t.started('turn-' + calls.length)
    if (t.text === 'first') await first.promise
    if (t.text === 'queued') await second.promise
    if (t.text === 'second') await third.promise
  })
  try {
    await server.openLocalProject!(root)
    const tree = (await (await fetch(base + '/tree', { headers: auth })).json()) as TreeRepo[]
    const worktreeId = tree[0]!.worktrees[0]!.id
    const create = { type: 'agent.create', hostId, worktreeId, agent: 'codex' } as const
    desk.send({ ...create, reqId: 'a', text: 'first' })
    await vi.waitFor(() => expect(calls).toEqual(['first']))
    // The provider can start before the creation reply reaches the socket.
    await vi.waitFor(() => expect(desk.ofType('agent.created').map((m) => m.reqId)).toEqual(['a']))
    const sessionId = desk.ofType('agent.created')[0]!.sessionId
    const queued = { type: 'agent.send', hostId, sessionId, reqId: 'q', text: 'queued' } as const
    desk.send(queued)
    await vi.waitFor(() => expect(desk.ofType('agent.done')).toHaveLength(1))
    const next = { ...create, reqId: 'b', text: 'second' }
    desk.send(next)
    desk.send({ ...create, reqId: 'a', text: 'first' })
    await vi.waitFor(() => expect(desk.ofType('agent.created').map((m) => m.reqId)).toEqual(['a', 'a']))
    expect(calls).toEqual(['first'])
    desk.ws.close()
    await vi.waitFor(() => expect(desk.ws.readyState).toBe(3))
    const again = await screen(server.url)
    again.send(next)
    first.resolve()
    await vi.waitFor(() => expect(calls).toEqual(['first', 'queued']))
    second.resolve()
    await vi.waitFor(() => expect(calls).toEqual(['first', 'queued', 'second']))
    await vi.waitFor(() => expect(again.ofType('agent.created').map((m) => m.reqId)).toEqual(['b']))
    again.send(queued)
    await vi.waitFor(() => expect(again.ofType('agent.done')[0]?.reqId).toBe('q'))
    expect(again.ofType('error')).toEqual([])
    expect(again.ofType('agent.created')).toHaveLength(1)
  } finally {
    first.resolve()
    second.resolve()
    third.resolve()
    await close()
  }
}, 20000)

test('an immediate provider failure still identifies the new chat but never resubmits it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'failed-ws-'))
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'failed-project-')))
  const run = vi.fn(async (turn: ProviderTurn) => {
    turn.connected('thread')
    throw new Error('lost acknowledgement')
  })
  const { desk, base, hostId, server, auth, close } = await connect(dir, run)
  try {
    await server.openLocalProject!(root)
    const tree = (await (await fetch(base + '/tree', { headers: auth })).json()) as TreeRepo[]
    const worktreeId = tree[0]!.worktrees[0]!.id
    const message = { type: 'agent.create', hostId, worktreeId, agent: 'codex', reqId: 'once', text: 'hello' } as const
    desk.send(message)
    await vi.waitFor(() => expect(desk.ofType('agent.created')).toHaveLength(1))
    expect(desk.ofType('error')).toEqual([])
    desk.send(message)
    await vi.waitFor(() => expect(desk.ofType('error')[0]?.reqId).toBe('once'))
    expect(run).toHaveBeenCalledTimes(1)
  } finally {
    await close()
  }
})
