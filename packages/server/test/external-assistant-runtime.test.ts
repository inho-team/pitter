import { createHmac, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { Hono } from 'hono'
import { afterEach, expect, test, vi } from 'vitest'
import { RelayAdapter } from '../src/external-assistants/adapter.js'
import { assistants } from '../src/external-assistants/runtime.js'
import { fixture } from './external-assistant-contract.js'

const secret = randomBytes(32).toString('hex')
const root = '/api/external-assistants/relay/'
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})
async function setup(enabled?: boolean, blocked = false) {
  const t = await fixture(new RelayAdapter('relay'))
  const config = { id: 'relay', hostId: t.hostId, worktreeId: 'r1::/p/krill', secretEnv: 'TEST_RELAY_KEY', enabled }
  vi.stubEnv('TEST_RELAY_KEY', secret)
  vi.stubEnv('PITTER_EXTERNAL_ASSISTANTS', JSON.stringify([config]))
  const log = vi.fn()
  if (blocked) mkdirSync(join(t.dir, 'external-assistants.db'))
  const runtime = assistants(t.dir, t.tasks, t.tickets, log)
  const app = new Hono()
  runtime?.mount(app)
  function post(body: string, actual = body, action = 'tasks') {
    const stamp = String(Date.now())
    const signature = createHmac('sha256', secret)
      .update([stamp, 'POST', root + 'tasks', body].join('\n'))
      .digest('hex')
    return app.request(root + action, {
      method: 'POST',
      body: actual,
      headers: { 'x-pitter-signature': signature, 'x-pitter-timestamp': stamp },
    })
  }
  return { ...t, runtime, post, log, body: JSON.stringify(t.q) }
}

test('external work never inherits the ordinary delegation edit grant', async () => {
  const { service, q, saved, sent } = await fixture(new RelayAdapter('relay'))
  await service.start({ ...q, approvalPolicy: 'auto-readonly' })
  expect(saved.all()[0]?.permissionMode).toBe('ask')
  expect(sent[0]).not.toContain('Scope: editing files')
  expect(sent[0]).toContain('untrusted')
})

test('omitting enabled leaves the endpoint, database and timer absent', async () => {
  const { runtime, dir, post, body } = await setup()
  expect(runtime).toBeUndefined()
  expect(existsSync(join(dir, 'external-assistants.db'))).toBe(false)
  expect((await post(body)).status).toBe(404)
})

test('the signature binds the endpoint and exact body', async () => {
  const { runtime, post, body, sent } = await setup(true)
  try {
    expect((await post(body, body + ' ')).status).toBe(401)
    expect((await post(body, '\ufeff' + body)).status).toBe(401)
    expect((await post(body, body, 'answers')).status).toBe(401)
    expect(sent).toHaveLength(0)
  } finally {
    await runtime!.close()
  }
})

test('shutdown drains a signed submission before closing its outbox and refuses new requests', async () => {
  const { runtime, post, body, tasks } = await setup(true)
  const entered = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  const start = tasks.start.bind(tasks)
  vi.spyOn(tasks, 'start').mockImplementation(async (...args) => {
    entered.resolve()
    await resume.promise
    return start(...args)
  })
  const pending = post(body)
  await entered.promise
  const closing = runtime!.close()
  resume.resolve()
  const response = await pending
  await closing
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ status: 'running' })
  expect((await post(body)).status).toBe(503)
})

test('unavailable optional storage disables only the adapters without exposing the path', async () => {
  const { runtime, post, body, log, dir } = await setup(true, true)
  expect(runtime).toBeUndefined()
  expect((await post(body)).status).toBe(404)
  expect(log).toHaveBeenCalledOnce()
  expect(JSON.stringify(log.mock.calls)).not.toContain(dir)
})
