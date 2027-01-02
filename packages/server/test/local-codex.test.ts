import { CodexItems } from '../src/agents/local-codex-items.js'
import { EventEmitter } from 'node:events'
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { PassThrough } from 'node:stream'
import { afterEach, expect, test, vi } from 'vitest'
import type { ProviderTurn } from '../src/agents/local-provider.js'
import { codexProvider } from '../src/agents/local-codex.js'

const launch = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', () => ({ spawn: launch }))
afterEach(() => {
  launch.mockReset()
})

const cwd = realpathSync(tmpdir())
const identity = { threadId: 'thread', turnId: 'turn' }
const manual = { approvalPolicy: 'on-request', approvalsReviewer: 'user' }
const sandbox = { type: 'readOnly', networkAccess: false }
const session = { ...manual, sandbox, cwd, thread: { id: 'thread', cwd, status: { type: 'idle' } } }

function fixture(options: { account?: null; thread?: unknown } = {}) {
  const stdin = new PassThrough()
  const stdout = new PassThrough()
  launch.mockReturnValue(Object.assign(new EventEmitter(), { stdin, stdout }))
  const controller = new AbortController()
  const turn = {
    cwd,
    sessionId: 'chat',
    dataDir: cwd,
    text: 'Read this',
    model: 'sample',
    effort: 'medium',
    files: [
      { image: true, name: 'a.png', path: 'a.png' },
      { image: false, name: 'data file.txt', path: 'data file.txt' },
    ],
    signal: controller.signal,
    connected: vi.fn(),
    started: vi.fn(),
    item: vi.fn(),
    question: vi.fn<NonNullable<ProviderTurn['question']>>(),
    quota: vi.fn(),
    usage: vi.fn(),
    approve: vi.fn<ProviderTurn['approve']>().mockResolvedValue('decline'),
  } satisfies ProviderTurn
  const send = (message: unknown) => {
    stdout.write(JSON.stringify(message) + '\n')
  }
  const notify = (method: string, params: object, id?: number) =>
    send({ method, id, params: { ...identity, ...params } })
  const finish = (status = 'completed') => notify('turn/completed', { turn: { id: 'turn', status } })
  const messages: { method?: string; params?: unknown; id?: number; result?: unknown; error?: unknown }[] = []
  let begin = () => finish()
  stdin.on('data', (chunk: Buffer) => {
    const message = JSON.parse(chunk.toString())
    messages.push(message)
    const reply = (result: unknown) => send({ id: message.id, result })
    switch (message.method) {
      case 'initialize':
        reply({})
        break
      case 'account/rateLimits/read':
        reply({ rateLimits: { primary: { usedPercent: 8, windowDurationMins: 300, resetsAt: 2000000000 } } })
        break
      case 'account/read':
        reply({ account: options.account === null ? null : { type: 'apiKey' } })
        break
      case 'config/read':
        reply({ config: { mcp_servers: { tool: { enabled: true } } } })
        break
      case 'thread/start':
      case 'thread/resume':
        reply(options.thread ?? session)
        break
      case 'turn/start':
        begin()
        if (!stdout.writableEnded) reply({ turn: { id: 'turn', status: 'inProgress' } })
        break
      case 'turn/interrupt':
        reply({})
        finish('interrupted')
        break
    }
  })
  const run = (onStart?: () => void, providerId?: string, mcpServers?: ProviderTurn['mcpServers']) => {
    if (onStart) begin = onStart
    return codexProvider().run({ ...turn, providerId, mcpServers })
  }
  return { controller, turn, notify, finish, messages, run, stdout }
}

test('resumes only the pinned conversation, locks permissions and sends attachments after persistence', async () => {
  const f = fixture()
  f.turn.connected.mockImplementation(() => expect(f.messages.some((m) => m.method === 'turn/start')).toBe(false))
  await f.run(undefined, 'thread')
  expect(launch).toHaveBeenCalledWith(
    'codex',
    expect.any(Array),
    expect.objectContaining({
      env: expect.objectContaining({ PITTER_AGENT_SESSION_ID: 'chat', PITTER_USER_DATA: cwd }),
    }),
  )
  expect(f.messages.map((m) => m.method)).toEqual([
    'initialize',
    'initialized',
    'account/read',
    'config/read',
    'thread/resume',
    'turn/start',
  ])
  expect(f.messages.at(-2)?.params).toMatchObject({
    ...manual,
    cwd,
    threadId: 'thread',
    sandbox: 'read-only',
    config: { mcp_servers: { tool: { enabled: false } } },
  })
  expect(f.messages.at(-1)?.params).toMatchObject({
    ...manual,
    threadId: 'thread',
    model: 'sample',
    effort: 'medium',
    sandboxPolicy: sandbox,
    input: [
      { type: 'text', text: 'Read this' },
      { type: 'localImage', path: 'a.png' },
      { type: 'text', text: expect.stringContaining('data file.txt') },
    ],
  })
  expect(f.turn.connected).toHaveBeenCalledWith('thread')
  expect(f.turn.started).toHaveBeenCalledWith('turn')
})

test('missing credentials prevent availability and submission', async () => {
  const f = fixture({ account: null })
  expect(await codexProvider().available()).toBe(false)
  const next = fixture({ account: null })
  await expect(next.run()).rejects.toThrow()
  expect([...next.messages, ...f.messages].some((m) => m.method === 'turn/start')).toBe(false)
})

test.each([
  { ...session, approvalPolicy: 'never' },
  { ...session, approvalsReviewer: 'auto_review' },
  { ...session, sandbox: { type: 'workspaceWrite' } },
  { ...session, sandbox: { type: 'readOnly', networkAccess: true } },
  { ...session, thread: { ...session.thread, id: 'different' } },
  { ...session, thread: { ...session.thread, status: { type: 'active' } } },
])('rejects unsafe or stale resumes before sending text', async (thread) => {
  const f = fixture({ thread })
  await expect(f.run(undefined, 'thread')).rejects.toThrow()
  expect(f.turn.connected).not.toHaveBeenCalled()
  expect(f.messages.at(-1)?.method).toBe('thread/resume')
})

test('does not submit if saving the conversation fails', async () => {
  const f = fixture()
  f.turn.connected.mockImplementation(() => {
    throw new Error('Not persisted')
  })
  await expect(f.run()).rejects.toThrow('Not persisted')
  expect(f.messages.at(-1)?.method).toBe('thread/start')
})

test('buffers early events, ignores unrelated and repeated completions and counts this turn only', async () => {
  const f = fixture()
  const item = { id: 'message', type: 'agentMessage', text: 'hello' }
  const usage = (inputTokens: number, outputTokens: number) => ({ inputTokens, outputTokens })
  await f.run(() => {
    f.notify('item/agentMessage/delta', { itemId: item.id, delta: 'hel' })
    f.notify('item/completed', { item, turnId: 'older' })
    f.notify('item/completed', { item, threadId: 'other' })
    f.notify('item/completed', { item })
    f.notify('item/completed', { item })
    f.notify('item/agentMessage/delta', { itemId: item.id, delta: 'stale' })
    f.notify('thread/tokenUsage/updated', { tokenUsage: { total: usage(105, 34), last: usage(5, 4) } })
    f.notify('thread/tokenUsage/updated', { tokenUsage: { total: usage(108, 35), last: usage(3, 1) } })
    f.finish()
  })
  expect(f.turn.started).toHaveBeenCalledBefore(f.turn.item)
  expect(f.turn.item.mock.calls.map(([item]) => item)).toMatchObject([
    { id: 'turn:item:message', revision: 1, text: 'hel', kind: 'assistant' },
    { id: 'turn:item:message', revision: 2, text: 'hello', kind: 'assistant' },
  ])
  expect(f.turn.usage).toHaveBeenLastCalledWith({ input: 8, output: 5 })
})

test('accepts one explicit decision, declines wider permissions and unsupported requests', async () => {
  const f = fixture()
  f.turn.approve.mockResolvedValueOnce('accept').mockResolvedValueOnce('acceptForSession')
  const method = 'item/commandExecution/requestApproval'
  const action = { itemId: 'cmd', command: 'example' }
  await f.run(() => {
    f.notify(method, action, 10)
    f.notify(method, { ...action, itemId: 'second' }, 11)
    f.notify(method, { ...action, turnId: 'other' }, 12)
    f.notify(method, { ...action, kind: 'writeStdin' }, 13)
    f.notify('item/permissions/requestApproval', { permissions: { network: { enabled: true } } }, 14)
    f.notify('unsupported/request', {}, 15)
    f.notify('item/started', {
      item: { type: 'fileChange', id: 'file', status: 'inProgress', changes: [{ path: 'test.txt', diff: '+line' }] },
    })
    f.notify('item/fileChange/requestApproval', { itemId: 'file' }, 16)
    f.notify('item/fileChange/requestApproval', { itemId: 'file', grantRoot: cwd }, 17)
    setImmediate(() => f.finish())
  })
  expect(f.turn.approve).toHaveBeenCalledTimes(3)
  expect(f.turn.approve).toHaveBeenLastCalledWith(
    expect.objectContaining({ approval: expect.objectContaining({ detail: 'test.txt\n+line' }) }),
    'turn:item:file',
  )
  const reply = (id: number) => f.messages.find((m) => m.id === id)
  expect(reply(10)?.result).toEqual({ decision: 'accept' })
  for (const id of [11, 12, 13, 16, 17]) expect(reply(id)?.result).toEqual({ decision: 'decline' })
  expect(reply(14)?.result).toEqual({ permissions: {}, scope: 'turn' })
  expect(reply(15)?.error).toBeDefined()
})

test('interrupts the exact turn while approval is pending and waits for cancellation', async () => {
  const f = fixture()
  f.turn.approve.mockImplementation(() => {
    f.controller.abort()
    return new Promise(() => {})
  })
  await expect(
    f.run(() => f.notify('item/commandExecution/requestApproval', { itemId: 'cmd', command: 'example' }, 9)),
  ).rejects.toMatchObject({ name: 'AbortError' })
  expect(f.messages.at(-1)).toMatchObject({ method: 'turn/interrupt', params: identity })
})

test('does not retry a lost submission', async () => {
  const f = fixture()
  await expect(f.run(() => f.stdout.end())).rejects.toThrow()
  expect(f.messages.filter((m) => m.method === 'turn/start')).toHaveLength(1)
  expect(launch).toHaveBeenCalledTimes(1)
})

test('records quota notifications without thread IDs or account data', async () => {
  const f = fixture()
  await f.run(() => {
    f.stdout.write(
      JSON.stringify({
        method: 'account/rateLimits/updated',
        params: {
          rateLimits: {
            primary: { usedPercent: 89, windowDurationMins: 300, resetsAt: 2000000000 },
            account: 'private',
          },
        },
      }) + '\n',
    )
    f.finish()
  })
  expect(f.turn.quota).toHaveBeenCalledWith([{ kind: 'session', usedPercent: 89, resetsAt: 2000000000000 }])
})

test('adds the chat bridge without enabling inherited MCP commands', async () => {
  const f = fixture()
  const url = 'http://127.0.0.1:1234/demo'
  await f.run(undefined, undefined, [{ name: 'docs', url }])
  expect(f.messages.find((m) => m.method === 'thread/start')?.params).toMatchObject({
    config: { mcp_servers: { tool: { enabled: false }, docs: { enabled: true, url } } },
  })
})

test('reads quota without opening a thread and recognizes only structured limit failures', async () => {
  const probe = fixture()
  expect(await codexProvider().readQuota?.()).toEqual([{ kind: 'session', usedPercent: 8, resetsAt: 2000000000000 }])
  expect(probe.messages.some((m) => m.method?.startsWith('thread/'))).toBe(false)
  const f = fixture()
  await expect(
    f.run(() =>
      f.notify('turn/completed', {
        turn: { id: 'turn', status: 'failed', error: { codexErrorInfo: 'usageLimitExceeded' } },
      }),
    ),
  ).rejects.toThrow('usage limit')
  const other = fixture()
  await expect(
    other.run(() =>
      other.notify('turn/completed', {
        turn: { id: 'turn', status: 'failed', error: { message: 'usageLimitExceeded' } },
      }),
    ),
  ).rejects.toThrow('Codex turn failed')
})

test('answers only a current non-secret requestUserInput using its provider question id', async () => {
  const t = fixture()
  const question = {
    id: 'color',
    header: 'Color',
    question: 'Choose one',
    isOther: false,
    isSecret: false,
    options: [{ label: 'Blue', description: 'Cool' }],
  }
  t.turn.question.mockResolvedValue([{ questionId: 'color', optionIds: ['0'] }])
  const result = t.run(() => {
    t.notify('item/tool/requestUserInput', { itemId: 'a', questions: [question] }, 21)
    t.notify('item/tool/requestUserInput', { itemId: 'b', questions: [question], turnId: 'old' }, 22)
    t.notify('item/tool/requestUserInput', { itemId: 'c', questions: [{ ...question, isSecret: true }] }, 23)
  })
  try {
    await vi.waitFor(() =>
      expect(t.messages).toContainEqual({ id: 21, result: { answers: { color: { answers: ['Blue'] } } } }),
    )
    expect(t.messages.find((m) => m.id === 22)?.error).toBeDefined()
    expect(t.messages.find((m) => m.id === 23)?.error).toBeDefined()
    expect(t.turn.question).toHaveBeenCalledTimes(1)
  } finally {
    t.finish()
    await result
  }
})

test('large patch and shell snapshots distinguish equal-length changes from repeated deliveries', () => {
  const { turn } = fixture()
  const items = new CodexItems(turn, 'thread', 'turn')
  const prefix = 'x'.repeat(256 * 1024)
  const patch = (end: string) =>
    items.receive('item/fileChange/patchUpdated', { itemId: 'edit', changes: [{ path: 'file', diff: prefix + end }] })
  const shell = (method: string, end: string, status: string) =>
    items.receive(method, {
      item: { type: 'commandExecution', id: 'cmd', command: 'example', aggregatedOutput: prefix + end, status },
    })
  const stringify = vi.spyOn(JSON, 'stringify')
  try {
    patch('a')
    patch('a')
    patch('b')
    patch('b')
    shell('item/started', 'a', 'inProgress')
    shell('item/completed', 'b', 'inProgress')
    shell('item/completed', 'b', 'completed')
    items.receive('item/started', { item: { type: 'commandExecution', id: 'state', status: 'inProgress' } })
    items.receive('item/completed', { item: { type: 'commandExecution', id: 'state', status: 'completed' } })
    expect(stringify.mock.calls.some(([value]) => value?.name === 'Edit' || value?.name === 'Shell')).toBe(false)
  } finally {
    stringify.mockRestore()
  }
  expect(
    turn.item.mock.calls.map(([item]) => [
      item.revision,
      item.tool?.name,
      (item.tool?.output ?? item.tool?.input)?.slice(-1),
    ]),
  ).toEqual([
    [1, 'Edit', 'a'],
    [2, 'Edit', 'b'],
    [1, 'Shell', 'a'],
    [2, 'Shell', 'b'],
    [1, 'Shell', ''],
    [2, 'Shell', ''],
  ])
})
