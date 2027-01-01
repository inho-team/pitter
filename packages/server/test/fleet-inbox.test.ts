import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, onTestFinished, test } from 'vitest'
import { BotInbox } from '../src/storage/bot-inbox.js'
import { start } from './external-fixture.js'
import { ClusterRouter } from '../src/hosts/cluster-routing.js'
import { LocalSessions } from '../src/agents/local-session.js'
import { openStore } from '../src/storage/store.js'
import { localProfile, providers, register } from './local-workflow-fixture.js'

const sender = { hostId: 'source', sessionId: 'private-sender' }

const yes = () => true
const day = 86400000

async function fixture(check: () => boolean = yes) {
  const dataDir = localProfile()
  const folder = join(dataDir, 'project')
  const { hostId, roots } = await register(dataDir, [folder])
  const root = roots[0]!
  const recipient = { hostId, sessionId: 'session' }
  const scope = { project: root.id, recipient }
  const store = openStore(dataDir)
  const localProviders = providers(async () => {
    throw Error('unexpected turn')
  })
  const sessions = new LocalSessions({ store, providers: localProviders, resolve: () => folder })
  try {
    await sessions.ensureAutomation({ ...recipient, worktreeId: root.worktree, agent: 'codex' })
  } finally {
    sessions.dispose()
    store.close()
  }
  let now = 0
  const router = new ClusterRouter()
  const free = { limit: 1, used: 0 }
  const report = (limit: number, used = 0) =>
    router.report(
      hostId,
      {
        tags: [],
        ai: { limit, used },
        build: free,
        device: free,
        ramGB: 8,
        diskGB: 100,
        battery: null,
        sleeping: false,
      },
      now,
      { waiting: 0, coordinatorActive: false },
    )
  const db = new DatabaseSync(':memory:')
  onTestFinished(() => db.close())
  const inbox = new BotInbox(db, () => now)
  let allow = true
  report(0)
  let access: boolean | undefined = true
  let hook: boolean | undefined = true
  const { local } = await start('ok', undefined, {
    dataDir,
    localProviders,
    fleetInbox: {
      inbox,
      now: () => now,
      allowed: ({ sender }) => allow && sender.sessionId !== 'blocked' && check(),
      router,
      access: () => access,
      hookReady: () => hook,
    },
  })
  function receive(
    key: string,
    change: Partial<typeof scope> = {},
    from = sender,
    action: 'question' | 'status' = 'question',
  ) {
    return inbox.receive(
      from,
      { ...scope, ...change, key, action, thread: 'private-thread', body: 'private-body' },
      yes,
    )
  }
  const call = (path = 'summary', args: object = scope) =>
    local('/api/v1/fleet/inbox/' + path, { method: 'POST', body: JSON.stringify(args) })
  const summary = async () => {
    const response = await call()
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    return response.json()
  }
  return {
    db,
    scope,
    recipient,
    router,
    report,
    setAccess: (value: boolean | undefined) => {
      access = value
    },
    setHook: (value: boolean | undefined) => {
      hook = value
    },
    elapse: (ms: number) => {
      now += ms
    },
    inbox,
    receive,
    call,
    summary,
    local,
    set: (value: number) => {
      now = value
      report(0)
    },
    revoke: () => {
      allow = false
    },
  }
}

test('summarizes queued turns without running work or exposing inbox content', async () => {
  const f = await fixture()
  for (let i = 0; i < 100; i++) f.receive('private-status-' + i, {}, sender, 'status')
  for (let i = 0; i < 3; i++) f.receive('private-question-' + i)
  f.set(500)
  const before = f.db.prepare('SELECT total_changes() AS n').get()
  const result = await f.summary()
  expect(result).toMatchObject({
    messages: 103,
    waiting: 3,
    queuedTurns: 1,
    reason: 'slots',
    oldestWaitMs: 500,
    latency: {
      acceptedToStored: { count: 103, medianMs: 0, p95Ms: 0 },
      storedToRead: { count: 0, medianMs: null, p95Ms: null },
    },
  })
  expect(JSON.stringify(result)).not.toContain('private')
  expect(f.db.prepare('SELECT total_changes() AS n').get()).toEqual(before)
  expect(f.inbox.active()).toEqual([])
})

test('checks project, host, session and sender on every expansion and omits event details', async () => {
  const f = await fixture()
  const { id } = f.receive('private-id')
  const foreign = [
    f.receive('other', { project: 'other' }),
    f.receive('host', { recipient: { ...f.recipient, hostId: 'other' } }),
    f.receive('session', { recipient: { ...f.recipient, sessionId: 'other' } }),
    f.receive('blocked', {}, { ...sender, sessionId: 'blocked' }),
  ]
  expect(await f.summary()).toMatchObject({ messages: 1, waiting: 1 })
  for (const item of foreign) expect((await f.call('history', { ...f.scope, id: item.id })).status).toBe(404)
  const batch = f.inbox.start(f.recipient, yes, yes)!
  f.set(10)
  f.inbox.report(id, batch.id, 'completed', 'private-result')
  const expanded = await f.call('history', { ...f.scope, id })
  expect(expanded.status).toBe(200)
  const detail = await expanded.json()
  expect(detail).toMatchObject({
    history: [
      { action: 'accepted', at: 0 },
      { action: 'stored', at: 0 },
      { action: 'read', at: 0 },
      { action: 'processing', at: 0 },
      { action: 'completed', at: 10 },
    ],
  })
  expect(JSON.stringify(detail)).not.toContain('private')
  expect(JSON.stringify(detail)).not.toContain(batch.id)
  f.revoke()
  expect((await f.call('history', { ...f.scope, id })).status).toBe(404)
  expect(await f.summary()).toMatchObject({ messages: 0, waiting: 0, queuedTurns: 0 })
})

test('counts each interval by its end in the last day and ignores replies until a final result', async () => {
  const f = await fixture()
  for (let i = 0; i < 21; i++) {
    f.set(i * 100)
    const { id } = f.receive(String(i))
    f.set(i * 100 + 1)
    const batch = f.inbox.start(f.recipient, yes, yes)!
    f.inbox.report(id, batch.id, 'replied', 'private-reply')
    f.set(i * 100 + 1 + i)
    f.inbox.report(id, batch.id, i === 20 ? 'failed' : 'completed', 'private-result')
    f.inbox.closeBatch(batch.id)
  }
  f.set(day + 102)
  expect(await f.summary()).toMatchObject({
    batches: 21,
    completed: 20,
    failed: 1,
    oldestWaitMs: null,
    latency: {
      acceptedToStored: { count: 19 },
      storedToRead: { count: 19, medianMs: 1 },
      readToProcessing: { count: 19, medianMs: 0 },
      processingToResult: { count: 20, medianMs: 10.5, p95Ms: 19 },
    },
  })
})

test('does not fill missing stages or include future observations', async () => {
  const f = await fixture()
  f.receive('old')
  f.set(100)
  f.inbox.start(f.recipient, yes, yes)
  f.db.exec("DELETE FROM bot_events WHERE json_extract(event,'$.action')='read'")
  f.set(50)
  expect(await f.summary()).toMatchObject({
    latency: { storedToRead: { count: 0, medianMs: null, p95Ms: null }, readToProcessing: { count: 0 } },
  })
  f.set(200)
  expect(await f.summary()).toMatchObject({
    latency: { storedToRead: { count: 0 }, readToProcessing: { count: 0 }, processingToResult: { count: 0 } },
  })
})

test('does not expose messages outside the inbox even when inspect alone would allow them', async () => {
  const f = await fixture()
  const id = 'plain-letter'
  f.inbox.accept({
    id,
    ...f.scope,
    sender,
    thread: 'thread',
    kind: 'request',
    attachments: [],
    header: '',
    body: 'private',
  })
  expect(f.inbox.inspect(id, yes)).toBeDefined()
  expect((await f.call('history', { ...f.scope, id })).status).toBe(404)
  expect((await f.call('summary', { ...f.scope, allowed: true })).status).toBe(400)
  expect((await f.call('history', { ...f.scope, id, project: '' })).status).toBe(400)
})

test('keeps a long wait visible when all completed samples have aged out', async () => {
  const f = await fixture()
  f.receive('old')
  f.set(day + 1)
  expect(await f.summary()).toMatchObject({
    oldestWaitMs: day + 1,
    latency: { acceptedToStored: { count: 0, medianMs: null, p95Ms: null } },
  })
})

test('does not turn a cancelled request or an intermediate reply into a result', async () => {
  const f = await fixture()
  const cancelled = f.receive('cancel')
  f.inbox.cancel(cancelled.id, yes)
  const question = f.receive('reply')
  const batch = f.inbox.start(f.recipient, yes, yes)!
  f.inbox.report(question.id, batch.id, 'replied', 'private')
  expect(await f.summary()).toMatchObject({
    cancelled: 1,
    completed: 0,
    waiting: 0,
    oldestWaitMs: null,
    latency: { processingToResult: { count: 0, medianMs: null, p95Ms: null } },
  })
})

test.each(['summary', 'history'])('rejects access withdrawn between status and inspect for %s', async (path) => {
  let checks = 0
  const f = await fixture(() => ++checks === 1)
  const { id } = f.receive('private')
  const response = await f.call(path, path === 'summary' ? f.scope : { ...f.scope, id })
  expect(response.status).toBe(404)
  expect(checks).toBe(2)
  expect(await response.text()).toBe('')
})

test('requires local authentication even for aggregate counts', async () => {
  const f = await fixture()
  const response = await f.local('/api/v1/fleet/inbox/summary', {
    method: 'POST',
    headers: { authorization: '' },
    body: JSON.stringify(f.scope),
  })
  expect(response.status).toBe(401)
})

test('excludes negative intervals and results dated after the query clock', async () => {
  const f = await fixture()
  f.set(10)
  const { id } = f.receive('clock')
  f.set(5)
  const batch = f.inbox.start(f.recipient, yes, yes)!
  f.set(25)
  f.inbox.report(id, batch.id, 'completed', 'private')
  f.set(20)
  expect(await f.summary()).toMatchObject({
    latency: {
      storedToRead: { count: 0 },
      readToProcessing: { count: 1, medianMs: 0 },
      processingToResult: { count: 0 },
    },
  })
})

test('uses live host capacity and hook state without claiming a slot', async () => {
  const f = await fixture()
  f.receive('queued')
  expect(await f.summary()).toMatchObject({ reason: 'slots', waiting: 1 })
  f.report(2, 2)
  expect(await f.summary()).toMatchObject({ reason: 'slots' })
  f.report(2, 1)
  expect(await f.summary()).toMatchObject({ reason: 'ready' })
  f.setHook(false)
  expect(await f.summary()).toMatchObject({ reason: 'hook' })
  expect(f.inbox.active()).toEqual([])
})

test.each(['revoked', 'unknown', 'stale', 'disconnected', 'hook', 'missing session', 'wrong project'])(
  'withholds counts and events for %s',
  async (mode) => {
    const f = await fixture()
    const target = { ...f.scope }
    if (mode === 'missing session') target.recipient = { ...f.recipient, sessionId: 'missing' }
    if (mode === 'wrong project') target.project = 'other'
    const { id } = f.receive('private', target)
    if (mode === 'revoked' || mode === 'unknown') {
      expect((await f.call()).status).toBe(200)
      f.setAccess(mode === 'revoked' ? false : undefined)
    }
    if (mode === 'hook') f.setHook(undefined)
    if (mode === 'stale') f.elapse(45000)
    if (mode === 'disconnected') f.router.disconnect(f.recipient.hostId, 0)
    for (const response of [await f.call('summary', target), await f.call('history', { ...target, id })]) {
      expect(response.status).toBe(404)
      expect(await response.text()).toBe('')
    }
  },
)

test('counts a live lease without mutating it and refuses an expired running owner', async () => {
  const f = await fixture()
  f.receive('pending')
  f.report(1)
  const lease = f.router.submit(
    { id: 'job', host: f.recipient.hostId, placement: 'pinned', kind: 'ai', requires: [] },
    0,
  )
  if (lease.state !== 'leased') throw Error('missing lease')
  expect(await f.summary()).toMatchObject({ reason: 'slots' })
  expect(f.router.start(lease, 1)).toBe(true)
  f.set(25000)
  f.report(1)
  f.elapse(5001)
  expect((await f.call()).status).toBe(404)
})

test('revalidates the recipient grant after inspecting the inbox', async () => {
  const f = await fixture(() => {
    f.setAccess(false)
    return true
  })
  f.receive('private')
  const response = await f.call()
  expect(response.status).toBe(404)
  expect(await response.text()).toBe('')
})

test('discards a stale summary if capacity changes while inspecting a message', async () => {
  const f = await fixture(() => {
    f.report(1)
    return true
  })
  f.receive('pending')
  const response = await f.call()
  expect(response.status).toBe(404)
  expect(await response.text()).toBe('')
})

test('does not expose errors thrown by the permission source', async () => {
  const f = await fixture(() => {
    throw Error('private authority details')
  })
  const { id } = f.receive('private')
  for (const response of [await f.call(), await f.call('history', { ...f.scope, id })]) {
    expect(response.status).toBe(404)
    expect(await response.text()).toBe('')
  }
})
