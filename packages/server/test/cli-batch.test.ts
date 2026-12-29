import { expect, test, vi } from 'vitest'
import { CLI_RISK } from '@pitter/protocol'
import { createCliRoutes, type CliServices } from '../src/cli/cli-access.js'
import { runBatch } from '../src/cli/cli-batch.js'
import { mcp } from '../src/external-assistants/mcp.js'
import type { AssistantService } from '../src/external-assistants/service.js'

const caller = { hostId: 'h', local: false, everywhere: false }
test('batch authenticates once, preserves caller restrictions and isolates failures', async () => {
  const auth = vi.fn((token?: string) => (token === 'ok' ? caller : undefined))
  const hosts = vi.fn(() => [])
  const app = createCliRoutes(
    {
      lookup: { hosts },
      tickets: { snapshot: () => ({ tickets: [] }) },
      tasks: { list: () => [] },
    } as unknown as CliServices,
    auth,
  )
  const post = (ops: unknown[], token = 'ok') =>
    app.request('/batch', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token },
      body: JSON.stringify({ ops }),
    })
  const r = await post([
    { cmd: 'host list' },
    { cmd: 'ticket show', args: { ticket: 'PIT-17' } },
    { cmd: 'task list' },
    { cmd: 'browser list' },
  ])
  expect(r.status).toBe(200)
  expect(await r.json()).toMatchObject({
    ok: true,
    results: [
      { id: 0, ok: true, data: { hosts: [] } },
      { id: 1, ok: false, error: { code: 'not_found' } },
      { id: 2, ok: true, data: { tasks: [] } },
      { id: 3, ok: false, error: { code: 'forbidden' } },
    ],
  })
  expect(auth).toHaveBeenCalledTimes(1)
  expect(hosts).toHaveBeenCalledWith(caller)
  expect((await post([{ cmd: 'host list' }], 'invalid')).status).toBe(401)
  expect((await post(Array(33).fill({ cmd: 'host list' }))).status).toBe(400)
  expect(hosts).toHaveBeenCalledTimes(1)
})
test('never routes changes, unknown commands, dangerous flags, or path traversal', async () => {
  const denied = [
    'task start',
    'task drop',
    'task send',
    'task gate',
    'task retry',
    'task close',
    'task stop',
    'task note',
    'session start',
    'session send',
    'session close',
    'session stop',
    'terminal create',
    'terminal send',
    'terminal close',
    'browser run',
    'browser finish',
    'browser login',
    'computer click',
    'computer use',
    'computer open',
    'plan run',
    'worktree sweep',
    'tool run',
    'install',
    'update',
    'goal verify',
  ] as const
  for (const cmd of denied) expect(CLI_RISK[cmd], cmd).not.toBe('read')
  const read = vi.fn()
  const ops = [
    ...denied.map((cmd) => ({ cmd })),
    { cmd: 'constructor' },
    { cmd: 'host list', args: { apply: true } },
    { cmd: 'session read', args: { session: '..' } },
  ]
  const r = await runBatch({ ops }, read, caller, new AbortController().signal)
  expect(read).not.toHaveBeenCalled()
  expect(r.results.slice(0, -1).every((r) => !r.ok && r.error.code === 'not_allowed')).toBe(true)
  expect(r.results.at(-1)).toMatchObject({ ok: false, error: { code: 'bad_request' } })
})
test('four readers at most, per-operation timeouts and global deadline', async () => {
  vi.useFakeTimers()
  try {
    const read = vi.fn(async () => new Promise<Response>(() => {}))
    const result = runBatch({ ops: Array(32).fill({ cmd: 'host list' }) }, read, caller, new AbortController().signal)
    expect(read).toHaveBeenCalledTimes(4)
    await vi.advanceTimersByTimeAsync(15000)
    expect(read).toHaveBeenCalledTimes(8)
    await vi.advanceTimersByTimeAsync(45000)
    expect((await result).results.every((r) => !r.ok && r.error.code === 'timeout')).toBe(true)
    expect(read).toHaveBeenCalledTimes(16)
  } finally {
    vi.useRealTimers()
  }
})
test('timed-out reads do not discard successful siblings', async () => {
  vi.useFakeTimers()
  try {
    const result = runBatch(
      { ops: [{ cmd: 'host list' }, { cmd: 'task list' }] },
      async (path) => (path === '/hosts' ? new Promise<Response>(() => {}) : Response.json({ tasks: [] })),
      caller,
      new AbortController().signal,
    )
    await vi.advanceTimersByTimeAsync(15000)
    expect((await result).results).toMatchObject([
      { ok: false, error: { code: 'timeout' } },
      { ok: true, data: { tasks: [] } },
    ])
  } finally {
    vi.useRealTimers()
  }
})
test('MCP validates corrections before dispatch and returns structured errors', async () => {
  const start = vi.fn(),
    status = vi.fn()
  const invoke = (name: string, args: unknown) =>
    mcp({ start, status } as unknown as AssistantService, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'pitter_task_' + name, arguments: args },
    })
  expect(await invoke('status', { taskId: 123 })).toMatchObject({
    error: { code: -32602, data: { issues: [{ field: 'taskId', got: 'number', expected: 'string' }] } },
  })
  expect(status).not.toHaveBeenCalled()
  const task = {
    id: '7d0e1c2a-0000-4000-8000-000000000001',
    source: 'sample',
    externalRef: {},
    Title: 123,
    brief: 'brief',
    replyTarget: { kind: 'poll', ref: 'r' },
    createdAt: ' 42 ',
    constraints: null,
  }
  expect(await invoke('start', { ...task, id: 3 })).toHaveProperty('error')
  expect(start).not.toHaveBeenCalled()
  expect(await invoke('start', task)).toMatchObject({
    result: { corrected: expect.arrayContaining([expect.objectContaining({ kind: 'mcp-type' })]) },
  })
  expect(start).toHaveBeenCalledWith(expect.objectContaining({ title: '123', createdAt: 42 }))
})

test('only the fixed query parameters reach the underlying readers', async () => {
  const read = vi.fn(async (_path: string, _init: RequestInit) => Response.json({}))
  const ops = [
    { cmd: 'session read', args: { session: 's/1', limit: 40 } },
    { cmd: 'task list', args: { all: true } },
    { cmd: 'knowledge refs search', args: { text: 'a&b', where: ['k=v', 'x=y'] } },
    { cmd: 'computer windows', args: { app: 'example' } },
    { cmd: 'computer windows', args: { app: 'example', action: 'click' } },
    { cmd: 'task list', args: { me: 'someone else' } },
  ]
  const r = await runBatch({ ops, me: 'self' }, read, caller, new AbortController().signal)
  expect(read.mock.calls.map(([path]) => path)).toEqual([
    '/sessions/s%2F1/entries?limit=40',
    '/tasks?me=self&all=1',
    '/knowledge/refs/search?q=a%26b&where=k%3Dv&where=x%3Dy',
    '/computer/windows',
  ])
  expect(read.mock.calls[3]?.[1]).toMatchObject({
    method: 'POST',
    body: JSON.stringify({ app: 'example', me: 'self' }),
  })
  expect(r.results.slice(4)).toMatchObject([
    { ok: false, error: { code: 'bad_request' } },
    { ok: false, error: { code: 'bad_request' } },
  ])
})

test('goal and profile batch reads use fixed routes and respect local-only previews', async () => {
  const read = vi.fn(async (_path: string, _init: RequestInit) => Response.json({}))
  const ops = [
    { cmd: 'goal list' },
    { cmd: 'goal show', args: { goal: 'g1' } },
    { cmd: 'goal resume', args: { goal: 'g1' } },
    { cmd: 'profile list' },
    { cmd: 'profile show', args: { id: 'antigravity' } },
    { cmd: 'profile effective', args: { member: 'm&x' } },
    { cmd: 'goal resume', args: { goal: 'g1', run: true } },
    { cmd: 'profile show', args: { id: '../gpt' } },
    { cmd: 'profile effective', args: { member: 'm', save: true } },
    ...['start', 'step', 'evidence', 'verify'].map((name) => ({ cmd: 'goal ' + name })),
  ]
  const result = await runBatch({ ops }, read, { ...caller, local: true }, new AbortController().signal)
  expect(read.mock.calls.map(([path]) => path)).toEqual([
    '/goals',
    '/goals/g1',
    '/goals/g1/resume',
    '/profiles',
    '/profiles/antigravity',
    '/profiles/effective?member=m%26x',
  ])
  expect(read.mock.calls.every(([, init]) => !init.method || init.method === 'GET')).toBe(true)
  expect(result.results.slice(6, 9).every((x) => !x.ok && x.error.code === 'bad_request')).toBe(true)
  expect(result.results.slice(9).every((x) => !x.ok && x.error.code === 'not_allowed')).toBe(true)
  read.mockClear()
  const remote = await runBatch({ ops: ops.slice(0, 6) }, read, caller, new AbortController().signal)
  expect(read.mock.calls.map(([path]) => path)).toEqual(['/profiles', '/profiles/antigravity'])
  expect(remote.results.filter((x) => !x.ok && x.error.code === 'forbidden')).toHaveLength(4)
})
