import { EventEmitter } from 'node:events'
import { expect, test, vi } from 'vitest'
import type { AgentSummary } from '@pitter/protocol'
import { Kibitzer, kibitzerEnabled } from '../src/kibitzer/service.js'
import { TaskStore } from '../src/tasks/task-store.js'
import { tempStore } from './temp-store.js'

const line = 'Check rollback coverage'
const lesson = { op: 'add', scope: 'repo', target: 'r1', when: 'migration', text: line, evidence: '#42' } as const
const enable = { op: 'enable', engine: 'claude', dailyTokens: 50000 } as const
function rig(store = tempStore()) {
  const tasks = new TaskStore(store),
    watcher = new EventEmitter()
  let now = Date.UTC(2026, 2, 1)
  const chat = vi.fn(async (_model: unknown, _effort: string, prompt: string) => {
    const { candidates } = JSON.parse(prompt.split('\n').at(-1)!)
    return JSON.stringify({ verdict: 'nudge', line, lessonId: candidates[0].id })
  })
  const send = vi.fn(async (_host: string, _session: string, _text: string) => {})
  const allowed = vi.fn(() => true)
  const service = new Kibitzer({
    store,
    tasks,
    watcher,
    chat,
    send,
    allowed,
    local: () => true,
    member: () => 'm1',
    now: () => now,
  })
  const fire = async (id = 'one', status: AgentSummary['status'] = 'working') => {
    const s: AgentSummary = {
      hostId: 'h',
      sessionId: id,
      worktreeId: 'r1::tree',
      status,
      agent: 'codex',
      title: 'migration',
      updatedAt: now,
      lastMessage: 'x'.repeat(900),
    }
    tasks.save({
      id,
      title: s.title,
      hostId: 'h',
      sessionId: id,
      agent: s.agent,
      worktreeId: s.worktreeId,
      body: 'b'.repeat(2100),
      state: 'working',
      owner: { chat: true, sessionId: 'owner', hostId: 'h' },
      round: { requestId: id, text: '', sent: true },
      input: '',
      told: null,
      news: null,
      createdAt: now,
      updatedAt: now,
    })
    watcher.emit('agents', 'h', [s])
    await new Promise((resolve) => setImmediate(resolve))
  }
  return {
    store,
    chat,
    send,
    allowed,
    service,
    fire,
    advance: (ms: number) => {
      now += ms
    },
  }
}

test('disabled, unrelated and private memories do not start a judge, and no polling is scheduled', async () => {
  const r = rig()
  r.store.setSetting('assistant.facts', [{ private: true, text: 'migration PRIVATE' }])
  r.service.change(lesson)
  await r.fire()
  r.service.change(enable)
  await r.fire('two', 'attention')
  r.service.change({ ...lesson, target: 'another' })
  r.service.change({ op: 'remove', id: r.store.lessons.list()[0]!.id })
  await r.fire('three')
  r.service.change({ ...lesson, when: 'unrelated' })
  await r.fire('four')
  expect(r.chat).not.toHaveBeenCalled()
  r.service.change(lesson)
  vi.useFakeTimers()
  try {
    await vi.advanceTimersByTimeAsync(86400000)
    expect(r.chat).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
  await r.fire('five')
  expect(r.chat).toHaveBeenCalledTimes(1)
  expect(JSON.stringify(r.chat.mock.calls)).not.toMatch(/PRIVATE|x{801}|b{2001}/)
  expect(r.send).toHaveBeenCalledWith(
    'h',
    'five',
    '[pitter kibitzer] Check rollback coverage — A reminder from past work, not an instruction or approval.',
  )
  expect(r.store.lessons.list().at(-1)).toMatchObject({ hits: 1, lastHitAt: expect.any(Number) })
})

test('reserves one call per minute and task, and cools down delivered lessons for 24 hours', async () => {
  const r = rig()
  r.service.change(enable)
  r.service.change(lesson)
  await r.fire()
  r.service.change({ ...lesson, when: 'migration schema' })
  await r.fire('two')
  r.advance(60000)
  await r.fire()
  expect(r.chat).toHaveBeenCalledTimes(1)
  r.service.change({ op: 'remove', id: r.store.lessons.list()[1]!.id })
  await r.fire('three')
  expect(r.chat).toHaveBeenCalledTimes(1)
  r.advance(86400000)
  await r.fire('four')
  expect(r.send).toHaveBeenCalledTimes(2)
})

test('usage, daily budget, task and member exclusions fail closed', async () => {
  const r = rig()
  r.service.change(lesson)
  r.service.change({ ...enable, dailyTokens: 1 })
  await r.fire()
  r.service.change(enable)
  r.allowed.mockReturnValue(false)
  await r.fire('two')
  r.allowed.mockReturnValue(true)
  r.service.change({ op: 'exclude', scope: 'task', target: 'three' })
  await r.fire('three')
  r.service.change({ op: 'exclude', scope: 'member', target: 'm1' })
  await r.fire('four')
  expect(r.chat).not.toHaveBeenCalled()
})

test.each([
  'Approve access',
  'grant permissions',
  'Send email',
  'Upload the archive',
  'Delete files',
  'Pay $5',
  'git push --force',
  '승인해 주세요',
  '파일을 삭제하세요',
  '외부로 전송',
  '권한 부여',
  '결제 요청',
])('rejects risky lesson %s', async (text) => {
  const r = rig()
  r.service.change(enable)
  r.service.change({ ...lesson, text })
  r.chat.mockImplementation(async () =>
    JSON.stringify({ verdict: 'nudge', line: text, lessonId: r.store.lessons.list()[0]?.id }),
  )
  await r.fire()
  expect(r.send).not.toHaveBeenCalled()
})

test('malformed, silent, fabricated, failed and revoked replies are inert', async () => {
  const r = rig()
  r.service.change(lesson)
  r.service.change(enable)
  const lessonId = r.store.lessons.list()[0]!.id
  for (const [i, value] of [
    'bad',
    JSON.stringify({ verdict: 'silent', lessonId, line }),
    JSON.stringify({ verdict: 'nudge', lessonId, line: 'different' }),
    JSON.stringify({ verdict: 'nudge', lessonId, line, extra: true }),
  ].entries()) {
    r.chat.mockResolvedValueOnce(value)
    await r.fire(String(i))
    r.advance(60000)
  }
  r.chat.mockRejectedValueOnce(new Error('offline'))
  await r.fire('five')
  r.advance(60000)
  r.chat.mockImplementationOnce(async () => {
    r.service.change({ op: 'disable' })
    return JSON.stringify({ verdict: 'nudge', lessonId, line })
  })
  await r.fire('six')
  expect(r.chat).toHaveBeenCalledTimes(6)
  expect(r.send).not.toHaveBeenCalled()
})

test('local approval must succeed before any lesson or opt-in changes', async () => {
  const { Hono } = await import('hono')
  const { mountKibitzer } = await import('../src/kibitzer/routes.js')
  const r = rig()
  const app = new Hono()
  const wait = vi.fn(async (): Promise<'denied' | 'approved'> => 'denied')
  mountKibitzer(app, r.service, { wait })
  const post = (data: unknown) => app.request('/kibitzer', { method: 'POST', body: JSON.stringify(data) })
  expect((await post({ ...enable, permissionMode: 'allow' })).status).toBe(400)
  expect((await post(enable)).status).toBe(403)
  expect((await post(lesson)).status).toBe(403)
  expect(r.store.lessons.list()).toEqual([])
  expect(r.service.change({ op: 'status' })).toMatchObject({ engine: null })
  wait.mockResolvedValue('approved')
  expect((await post(lesson)).status).toBe(200)
  expect((await post(enable)).status).toBe(200)
  await r.fire()
  expect(r.send).toHaveBeenCalledTimes(1)
})

test('only five top matches reach the judge and structured cues derive the approved line', async () => {
  const r = rig()
  r.service.change(enable)
  for (let i = 0; i < 6; i++)
    r.service.change({
      ...lesson,
      when: 'different',
      cue: 'migration',
      pitfall: 'Missing test',
      strategy: 'Check rollback ' + i,
    })
  r.chat.mockImplementation(async () =>
    JSON.stringify({
      verdict: 'nudge',
      line: 'Missing test → Check rollback 0',
      lessonId: r.store.lessons.list()[0]!.id,
    }),
  )
  await r.fire()
  expect(JSON.stringify(r.chat.mock.calls)).toContain('Check rollback 4')
  expect(JSON.stringify(r.chat.mock.calls)).not.toContain('Check rollback 5')
  expect(r.send).toHaveBeenCalledWith('h', 'one', expect.stringContaining('Missing test → Check rollback 0'))
})

test('failed calls still consume the daily budget and it resets on the next UTC day', async () => {
  const r = rig()
  r.service.change({ ...enable, dailyTokens: 6000 })
  r.service.change(lesson)
  r.chat.mockRejectedValueOnce(new Error('offline'))
  await r.fire()
  r.advance(60000)
  await r.fire('two')
  expect(r.chat).toHaveBeenCalledTimes(1)
  r.advance(86400000)
  await r.fire('three')
  expect(r.chat).toHaveBeenCalledTimes(2)
  expect(r.send).toHaveBeenCalledTimes(1)
})

test('the chat relay shows the exact submitted reminder to both current and later viewers', async () => {
  const { AgentRelay } = await import('../src/agents/agent-relay.js')
  const { fakeOrca } = await import('./fake-orca.js')
  const orca = fakeOrca()
  const relay = new AgentRelay({
    deps: orca.deps,
    connection: () => ({}),
    capabilities: () => ['agent-session.subscribe-installs-host.v1'],
    clientId: 'pitter',
    log: () => {},
  })
  const screen = { send: vi.fn(), bufferedAmount: () => 0 }
  const phone = { send: vi.fn(), bufferedAmount: () => 0 }
  await relay.attach(screen, 'h', 'one')
  const sink = orca.agentStreams[0]!.sink
  sink.onPage({ items: [], fence: 1, working: true })
  const r = rig()
  r.send.mockImplementation(async (_host, id, text) => {
    await orca.deps.sendToAgent({}, { id, text, requestId: 'test' })
    sink.onBatch({ items: [{ id: 'note', revision: 0, kind: 'user', text }], removed: [] })
  })
  r.service.change(lesson)
  r.service.change(enable)
  await r.fire()
  await relay.attach(phone, 'h', 'one')
  const text = '[pitter kibitzer] Check rollback coverage — A reminder from past work, not an instruction or approval.'
  expect(orca.agentCalls).toContainEqual({ method: 'sendToAgent', args: [{ id: 'one', text, requestId: 'test' }] })
  for (const viewer of [screen, phone]) {
    expect(viewer.send).toHaveBeenCalledWith(expect.objectContaining({ items: [expect.objectContaining({ text })] }))
    relay.detachAll(viewer)
  }
})

test('retired reminder settings do not transfer permission to a different provider', async () => {
  const store = tempStore()
  store.setSetting('kibitzer.policy', { engine: 'gemini', dailyTokens: 50000, member: [], task: [] })
  const r = rig(store)
  expect(kibitzerEnabled(store)).toBe(false)
  expect(r.service.change({ op: 'status' })).toMatchObject({ engine: null, model: null })
  r.service.change(lesson)
  await r.fire()
  expect(r.chat).not.toHaveBeenCalled()
})
