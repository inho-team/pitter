import { phoneFetch } from './socket-ticket.js'
import { AssistantStore } from '../src/external-assistants/store.js'
import { createHmac, randomBytes } from 'node:crypto'
import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import { expect, test, vi, afterEach } from 'vitest'
import { MemoryAdapter, RelayAdapter } from '../src/external-assistants/adapter.js'
import { SlackAdapter } from '../src/external-assistants/adapters/slack/adapter.js'
import { AdapterRegistry, configured } from '../src/external-assistants/registry.js'
import { mountAssistant } from '../src/external-assistants/routes.js'
import { cleanup } from './cli-fixture.js'
import { pair, start } from './external-fixture.js'
import { contract, fixture } from './external-assistant-contract.js'

const secret = randomBytes(32).toString('hex')
contract(() => new MemoryAdapter('memory'))
contract(() => new RelayAdapter('relay'))
contract(() => new SlackAdapter('slack', 'C123', secret))
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
test('only enabled and valid adapters register once', () => {
  const registry = new AdapterRegistry()
  const adapter = new MemoryAdapter('one')
  registry.register(adapter)
  expect(registry.adapters.size).toBe(0)
  registry.register(adapter, true)
  expect(() => registry.register(adapter, true)).toThrow()
  const bad = new RelayAdapter('two')
  bad.capabilities.supportsInboundPush = false
  expect(() => registry.register(bad, true)).toThrow()
  bad.capabilities.supportsPolling = true
  expect(() => registry.register(bad, true)).toThrow()
  expect(configured({}).settings.size).toBe(0)
})
const path = '/api/external-assistants/relay/'
function signed(base: string, action: string, value?: unknown, stamp = Date.now(), key = secret, cookie = '') {
  const method = value === undefined ? 'GET' : 'POST'
  const body = JSON.stringify(value)
  const signature = createHmac('sha256', key)
    .update([stamp, method, path + action, body ?? ''].join('\n'))
    .digest('hex')
  return phoneFetch(base + path + action, {
    method,
    ...(body ? { body } : {}),
    headers: {
      cookie,
      'x-pitter-timestamp': String(stamp),
      'x-pitter-signature': signature,
      'content-type': 'application/json',
    },
  })
}

test('device authorization precedes adapter verification on ExternalAccess', async () => {
  vi.stubEnv(
    'PITTER_EXTERNAL_ASSISTANTS',
    JSON.stringify([{ id: 'relay', enabled: true, secretEnv: 'TEST_HMAC', hostId: 'test', worktreeId: 'test' }]),
  )
  vi.stubEnv('TEST_HMAC', secret)
  const t = await start()
  const base = 'http://127.0.0.1:' + (await t.enable()).port
  expect((await signed(base, 'events')).status).toBe(401)
  const { cookie } = await pair(t, base)
  expect((await signed(base, 'events', undefined, Date.now(), 'bad', cookie)).status).toBe(401)
  expect((await signed(base, 'events', undefined, Date.now(), secret, cookie)).status).toBe(200)
})

test('signed loopback and MCP share a task, one clarification and completion', async () => {
  const { service, q, settle, sent } = await fixture(new RelayAdapter('relay'))
  const app = new Hono()
  mountAssistant(app, service, secret)
  const base = await new Promise<string>((resolve) => {
    const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 }, (info) =>
      resolve('http://127.0.0.1:' + info.port),
    )
    cleanup.push(() => new Promise<void>((done) => server.close(() => done())))
  })
  expect((await signed(base, 'tasks', q, Date.now() - 301000)).status).toBe(401)
  expect((await signed(base, 'tasks', q, Date.now(), 'bad')).status).toBe(401)
  expect((await signed(base, 'tasks', q)).status).toBe(200)
  const tool = async (name: string, args: unknown) => {
    const r = await signed(base, 'mcp', {
      id: 1,
      jsonrpc: '2.0',
      method: 'tools/call',
      params: { name: 'pitter_task_' + name, arguments: args },
    })
    const result = (await r.json()) as { result: { content: [{ text: string }] } }
    return JSON.parse(result.result.content[0].text)
  }
  expect(await tool('start', q)).toMatchObject({ status: 'running' })
  settle('question', 'Which file?')
  const { question } = await tool('status', { taskId: q.id })
  const answer = { taskId: q.id, questionId: question.id, answer: 'a.ts' }
  expect(await tool('answer', answer)).toMatchObject({ accepted: true })
  expect((await signed(base, 'answers', answer)).status).toBe(409)
  expect(sent).toHaveLength(2)
  expect(sent[1]).toContain('clarification')
  settle('done', 'https://github.com/example/project/pull/23')
  expect(await tool('status', { taskId: q.id })).toMatchObject({ status: 'done', links: [{ kind: 'pr' }] })
  const page = (await (await signed(base, 'events?cursor=0')).json()) as {
    events: { status: string }[]
    cursor: number
  }
  expect(page.events.map((e) => e.status)).toEqual(['queued', 'running', 'needs_input', 'running', 'done'])
  expect((await signed(base, 'ack', { cursor: page.cursor })).status).toBe(204)
})

test('expired questions are rejected and poll delivery shares the push reservation', async () => {
  const adapter = new MemoryAdapter('poll')
  const { service, q, settle, sent } = await fixture(adapter)
  Object.assign(adapter, { pullTasks: async () => ({ tasks: [q], nextCursor: '1' }) })
  adapter.capabilities.supportsPolling = true
  await Promise.all([service.start(q), service.tick(new AbortController().signal)])
  settle('question', 'Which file?')
  const question = service.status(q.id)!.question!
  vi.spyOn(Date, 'now').mockReturnValue(question.expiresAt!)
  expect((await service.answer({ taskId: q.id, questionId: question.id, answer: 'file' })).accepted).toBe(false)
  expect(sent).toHaveLength(1)
})
test('Slack retries in order on a fixed URL and channel without redirects', async () => {
  const { service, q } = await fixture(new SlackAdapter('slack', 'C123', secret))
  await expect(service.start({ ...q, externalRef: {} })).rejects.toThrow()
  const post = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ ok: false }))
    .mockResolvedValue(Response.json({ ok: true }))
  vi.stubGlobal('fetch', post)
  await service.start(q)
  await service.outbox.flush()
  await service.outbox.flush()
  expect(post).toHaveBeenCalledTimes(1)
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 2000)
  await service.outbox.flush()
  expect(post).toHaveBeenCalledTimes(2)
  expect(post.mock.calls[0]![1].body).toBe(post.mock.calls[1]![1].body)
  expect(post.mock.calls[0]![1].signal).not.toBe(post.mock.calls[1]![1].signal)
  expect(post).toHaveBeenCalledWith(
    'https://slack.com/api/chat.postMessage',
    expect.objectContaining({ redirect: 'error', body: expect.stringContaining(q.externalRef.threadId!) }),
  )
})

test('an external ticket updates the board without firing unrelated workflows', async () => {
  const { service, q, tickets } = await fixture(new RelayAdapter('relay'))
  const onTicket = vi.fn()
  const onBoard = vi.fn()
  tickets.on('ticketEvent', onTicket)
  tickets.on('tickets', onBoard)
  await service.start(q)
  expect(onBoard).toHaveBeenCalledTimes(1)
  expect(onTicket).not.toHaveBeenCalled()
  tickets.create({ title: 'Internal' })
  expect(onTicket).toHaveBeenCalledTimes(1)
})

test('adapter identity isolates reservations, event history and workspace changes', async () => {
  const { service, store, q } = await fixture(new RelayAdapter('relay'))
  await service.start(q)
  const reopened = new AssistantStore(store.db, 'relay')
  expect(reopened.reserve(q)).toBe(false)
  expect(reopened.latest(q.id)).toMatchObject({ status: 'running', seq: 2 })
  const other = new AssistantStore(store.db, 'other')
  expect(other.latest(q.id)).toBeUndefined()
  expect(other.reserve({ ...q, source: 'other' })).toBe(true)
  expect(other.row(q.id)?.internal).not.toBe(reopened.row(q.id)?.internal)
  expect(() => new AssistantStore(store.db, 'relay', 'another workspace')).toThrow()
})
