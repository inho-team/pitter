import { randomUUID } from 'node:crypto'
import { beforeEach, expect, test } from 'vitest'
import { createCliRoutes } from '../src/cli/cli-access.js'
import type { CliCaller } from '../src/callers/cli-caller.js'
import { ChatHalt } from '../src/tasks/chat-halt.js'
import { CliSessions } from '../src/tasks/cli-sessions.js'
import { CliMessages } from '../src/callers/cli-messages.js'
import { CliTasks } from '../src/tasks/cli-tasks.js'
import { CliTerminals } from '../src/cli/cli-terminals.js'
import { TaskStore, taskView } from '../src/tasks/task-store.js'
import { type SavedTask } from '../src/storage/records.js'
import { TeamsService } from '../src/teams/teams.js'
import { TicketsService } from '../src/teams/tickets.js'
import { PaperTrades } from '../src/trading/paper-trades.js'
import { Drafts } from '../src/shared/terminal-draft.js'
import { agent, from, rig, wt } from './cli-fixture.js'

// The permission table of the design. Who (local, a blocked device, an allowed device) can do what on which device.
const ID = '7d0e1c2a-0000-4000-8000-000000000001'
const on = (name: string) => ({
  name,
  worktrees: [wt(`/p/${name}`)],
  agents: [agent({ sessionId: `s-${name}`, worktreeId: `r1::/p/${name}` })],
})

const taskViewOf = (t: SavedTask) => taskView(t, 'x', 'ok')

let resetChats: () => void
let finishTasks: () => void
let touched: string[]
let call: (
  by: 'local' | 'kept' | 'free' | 'chats',
  method: string,
  path: string,
  body?: object,
) => Promise<{ status: number; message?: string }>
let ids: string[]
let batch: (by: string) => Promise<unknown>

beforeEach(async () => {
  touched = []
  const mark =
    <T>(what: string, r: T) =>
    async () => (touched.push(what), r)
  const devices = [{ ...on('mac'), local: true }, on('mini')]
  const t = await rig(devices, 2000, {
    submitAutomation: async ({ sessionId }) => (touched.push('send'), { sessionId, status: 'queued' }),
    ensureAutomation: async (a) => (touched.push('agent'), agent(a)),
    stop: ({ hostId }) => {
      touched.push('stop')
      devices[ids.indexOf(hostId)]!.agents[0]!.status = 'idle'
    },
    close: ({ hostId }) => {
      touched.push('end')
      devices[ids.indexOf(hostId)]!.agents.length = 0
    },
    waitAutomation: async ({ hostId }) => {
      touched.push(hostId)
      return { status: 'done', sessionId: 's-mac' }
    },
  })
  const terminals = new CliTerminals(
    t.hosts,
    t.lookup,
    {
      drafts: new Drafts(),
      sessions: async (hostId) => {
        const { name } = devices[t.ids.indexOf(hostId)]!
        return [
          {
            id: 't-' + name,
            pid: 1,
            cwd: '/p/' + name,
            shell: 'zsh',
            title: 'shell',
            createdAt: '',
            cols: 80,
            rows: 24,
            alive: true,
            gap: false,
            worktreeId: 'r1::/p/' + name,
          },
        ]
      },
      open: mark('terminal', 'krill:made'),
      history: mark('read', { lines: [], limited: false }),
      input: mark('input', undefined),
      close: mark('close', undefined),
    },
    t.store,
    () => {},
    () => (sink) => {
      touched.push('wait')
      sink.onEnd({ reason: 'end' })
      return () => {}
    },
  )
  resetChats = () => {
    for (const d of devices) d.agents = on(d.name).agents
  }
  ids = t.ids
  // The terminals of both devices count as made by Pitter, so that the reason for blocking is not "Pitter did not make it".
  for (const [i, n] of ['mac', 'mini'].entries())
    t.store.cliTerminals.save(n, { requestId: n, hostId: ids[i]!, handle: `krill:t-${n}`, digest: 'x' }, 1)
  const teams = new TeamsService(t.store)
  const callers: Record<string, CliCaller> = {
    local: t.lookup.local(),
    kept: from(ids[1]!),
    chats: { ...from(ids[1]!), otherChats: true },
    free: from(ids[1]!, true),
  }
  const messages = new CliMessages(t.hosts, t.lookup, () => undefined)
  const saved = new TaskStore(t.store)
  finishTasks = () => {
    for (const t of saved.all()) saved.update(t.id, { state: 'done' })
  }
  const watch = {
    check: () => {},
    halt: async () => ({ outcome: 'unconfirmed' as const, queued: false }),
    view: taskViewOf,
    wait: async () => ({ task: taskViewOf(saved.all()[0]!), timedOut: true }),
  }
  const halts = new ChatHalt({ hosts: t.hosts })
  const sessions = new CliSessions({
    hosts: t.hosts,
    lookup: t.lookup,
    messages,
    halts,
    store: t.store,
    tasks: saved,
    assistant: () => undefined,
  })
  const app = createCliRoutes(
    {
      teamRun: async (_, me) => ({ id: me === 'participant' ? ID : null }),
      tickets: new TicketsService(t.store, teams),
      teams,
      paperTrades: new PaperTrades(t.store),
      lookup: t.lookup,
      messages,
      sessions,
      tasks: new CliTasks(t.hosts, t.lookup, messages, saved, watch),
      terminals,
      browser: {} as never,
      computer: {} as never,
      video: {} as never,
      scenes: {} as never,
      design: {} as never,
      capture: {} as never,
    },
    (token) => (token === undefined ? undefined : callers[token]),
  )
  batch = async (by) => {
    const args = { session: 's-mac', host: 'mac' }
    const response = await app.request('/batch', {
      method: 'POST',
      headers: { authorization: `Bearer ${by}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        ops: [
          { cmd: 'session show', args },
          { cmd: 'session read', args },
        ],
      }),
    })
    return response.json()
  }
  call = async (by, method, path, body) => {
    const r = await app.request(path, {
      method,
      headers: { authorization: `Bearer ${by}`, 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    const b = (await r.json()) as { message?: string }
    return { status: r.status, ...(b.message ? { message: b.message } : {}) }
  }
})

const here = { cwd: '/p/mini', real: '/p/mini' }
const msg = { requestId: ID, body: 'hello', from: { here } }
const start = (n: string) => ['POST', '/sessions', { ...msg, agent: 'claude', worktreeId: `r1::/p/${n}` }] as const
const task = (n: string) =>
  ['POST', '/tasks', { ...msg, title: 'Task', agent: 'claude', worktreeId: `r1::/p/${n}` }] as const
const create = (n: string) =>
  ['POST', '/terminals', { requestId: ID, retry: false, worktreeId: `r1::/p/${n}` }] as const
const keys = { text: 'ls', enter: true, interrupt: false }

const OTHER_CHATS: [string, string, object?][] = [
  ['POST', '/sessions/s-mac/messages', msg],
  ['POST', '/sessions/s-mac/messages', { ...msg, host: 'mac' }],
  ['GET', '/sessions/s-mac/entries?limit=5&host=device-0'],
  ['GET', '/sessions/s-mac/entries?limit=5'],
  ['GET', `/requests/${ID}/wait?timeoutMs=1000&host=mac`],
]
test.each(OTHER_CHATS)('remote chat access defaults to this computer: %s %s', async (method, path, body) => {
  expect(await call('kept', method, path, body)).toMatchObject({
    status: 403,
    message: expect.stringContaining('Settings'),
  })
  expect(touched).toEqual([])
})

test('batch preserves chat permissions for history and message previews', async () => {
  expect(await batch('kept')).toMatchObject({
    results: [
      { ok: true, data: { sessions: [{ lastMessage: null }] } },
      { ok: false, error: { code: 'forbidden' } },
    ],
  })
  expect(await batch('chats')).toMatchObject({
    results: [{ ok: true, data: { sessions: [{ lastMessage: 'secret answer' }] } }, { ok: true }],
  })
})

test('waiting without a host asks only the calling computer', async () => {
  expect(await call('kept', 'GET', `/requests/${ID}/wait?timeoutMs=1000`)).toEqual({ status: 200 })
  expect(touched).toEqual([ids[1]])
})

test.each(OTHER_CHATS)('granted chat access: %s %s', async (method, path, body) => {
  for (const by of ['local', 'chats', 'free'] as const)
    expect(await call(by, method, path, body)).toEqual({ status: 200 })
})

test('chat access does not allow starting chats or using terminals', async () => {
  expect((await call('chats', ...start('mac'))).status).toBe(403)
  expect((await call('chats', ...create('mac'))).status).toBe(403)
  expect(touched).toEqual([])
})

const ANYWHERE: [string, string, object?][] = [
  ['GET', '/hosts'],
  ['GET', '/worktrees'],
  ['GET', '/sessions'],
  ['GET', '/sessions/s-mac'],
  ['GET', `/requests/${ID}/wait?timeoutMs=1000`],
  ['GET', '/sessions/s-mini/entries?limit=5&host=mini'],
  ['GET', `/requests/${ID}/wait?timeoutMs=1000&host=mini`],
  ['POST', '/sessions/s-mini/messages', { ...msg, host: 'mini' }],
  ['GET', '/terminals'],
  ['GET', '/tasks?all=1'],
  ['POST', '/tickets', { title: 'New ticket' }],
  ['GET', '/tickets'],
  ['PATCH', '/tickets/PIT-1', { status: 'done' }],
]
test.each(ANYWHERE)('a blocked device can do this too: %s %s', async (method, path, body) => {
  await call('local', 'POST', '/tickets', { title: 'Existing ticket' })
  for (const by of ['local', 'kept', 'free'] as const)
    expect(await call(by, method, path, body), by).toEqual({ status: 200 })
})

test('a blocked device can place a ticket only in its own worktrees', async () => {
  await call('local', 'POST', '/tickets', { title: 'Existing ticket' })
  const status = async (by: 'local' | 'kept' | 'free', name: string) => {
    const worktreeId = `r1::/p/${name}`
    const rows = [{ title: 'New ticket', worktreeId }]
    return [
      (await call(by, 'POST', '/tickets', { title: 'New ticket', worktreeId })).status,
      (await call(by, 'PATCH', '/tickets/PIT-1', { worktreeId })).status,
      (await call(by, 'POST', '/tickets/set', { requestId: randomUUID(), rows })).status,
    ]
  }
  expect(await status('kept', 'mac')).toEqual([403, 403, 403])
  expect(await status('kept', 'mini')).toEqual([200, 200, 200])
  for (const by of ['local', 'free'] as const) expect(await status(by, 'mac')).toEqual([200, 200, 200])
})

const OWN = (n: string): [string, readonly [string, string, object?], string][] => [
  ['start a chat', start(n), 'agent'],
  ['hand out work', task(n), 'agent'],
  ['stop a chat', ['POST', `/sessions/s-${n}/stop`, { from: { here } }], 'stop'],
  ['close a chat', ['POST', `/sessions/s-${n}/close`, { from: { here }, stop: true }], 'end'],
  ['create a terminal', create(n), 'terminal'],
  ['read a terminal', ['GET', `/terminals/krill:t-${n}/output?limit=5`], 'read'],
  ['wait for a terminal', ['POST', `/terminals/krill:t-${n}/wait`, { ended: true }], 'wait'],
  ['type into a terminal', ['POST', `/terminals/krill:t-${n}/input`, keys], 'input'],
  ['close a terminal', ['POST', `/terminals/krill:t-${n}/close`, {}], 'close'],
]
test.each(OWN('mini').map((own, i) => [own[0], own, OWN('mac')[i]!] as const))(
  'only on its own device: %s',
  async (_name, [, own, effect], [, mac]) => {
    for (const host of [undefined, 'mac', ids[0]!]) {
      touched.length = 0
      const [method, path, body] = mac
      const at = host && body ? { ...body, host } : body
      const url = host && !body ? `${path}&host=${host}` : path
      const r = await call('kept', method, url, at)
      expect(r.status).toBe(403)
      expect(r.message).toContain('only on the device itself')
      expect(touched).toEqual([])
    }
    expect((await call('kept', ...own)).status).toBe(200)
    if (effect !== 'agent' && effect !== 'terminal') expect(touched).toContain(effect)
    for (const by of ['local', 'free'] as const) {
      touched.length = 0
      // Uses a new ID so that it does not collide with one made earlier under the same request ID.
      const requestId = crypto.randomUUID()
      const [method, path, body] = mac
      const b = body && 'requestId' in body ? { ...body, requestId } : body
      expect((await call(by, method, path, b)).status, by).toBe(200)
      expect(touched.length, by).toBeGreaterThan(0)
      finishTasks()
      resetChats()
    }
  },
)

test('the request ID of a terminal made on the local Mac does not reveal that terminal', async () => {
  const requestId = crypto.randomUUID()
  const body = { requestId, retry: false, worktreeId: 'r1::/p/mac' }
  expect((await call('local', 'POST', '/terminals', body)).status).toBe(200)
  expect((await call('kept', 'POST', '/terminals', { ...body, retry: true })).status).toBe(403)
})

test('does not run with a missing device either, and the browser stays blocked even when allowed', async () => {
  touched.length = 0
  for (const [method, path, body] of [start('mac'), create('mac')])
    expect((await call('kept', method, path, { ...body, host: 'none' })).status).toBe(404)
  expect(touched).toEqual([])
  for (const by of ['kept', 'free'] as const)
    for (const [m, p] of [
      ['GET', '/browser/spaces'],
      ['POST', '/browser/spaces'],
      ['POST', '/browser/spaces/x/runs'],
    ] as const)
      expect(await call(by, m, p, m === 'POST' ? {} : undefined)).toEqual({
        status: 403,
        message: 'Browser commands work only on the computer that has the Pitter app.',
      })
})

test('video commands are accepted only on the computer that has the app', async () => {
  for (const by of ['kept', 'free'] as const)
    for (const [m, p] of [
      ['GET', '/video/status'],
      ['GET', '/video/jobs'],
      ['POST', '/video/jobs'],
      ['POST', '/video/jobs/x/cancel'],
    ] as const)
      expect(await call(by, m, p, m === 'POST' ? {} : undefined)).toEqual({
        status: 403,
        message: 'Video commands work only on the computer that has the Pitter app.',
      })
})

test('3D scene commands are accepted only on the computer that has the app', async () => {
  for (const by of ['kept', 'free'] as const)
    for (const [m, p] of [
      ['GET', '/scenes'],
      ['POST', '/scenes'],
      ['GET', '/scenes/x/files'],
      ['POST', '/scenes/x/shot'],
    ] as const)
      expect(await call(by, m, p, m === 'POST' ? {} : undefined)).toEqual({
        status: 403,
        message: '3D scene commands work only on the computer that has the Pitter app.',
      })
})

test('UI check commands are accepted only on the computer that has the app', async () => {
  for (const by of ['kept', 'free'] as const)
    expect(await call(by, 'POST', '/design/check', {})).toEqual({
      status: 403,
      message: 'UI check commands work only on the computer that has the Pitter app.',
    })
})

test('accepts capture commands only on the computer with the app', async () => {
  for (const by of ['kept', 'free'] as const)
    for (const [m, p] of [
      ['GET', '/capture/screens'],
      ['POST', '/capture/shot'],
      ['GET', '/capture/menu/app'],
    ] as const)
      expect(await call(by, m, p, m === 'POST' ? {} : undefined)).toEqual({
        status: 403,
        message: 'Capture commands work only on the computer that runs the Pitter app.',
      })
})

test('team participants must use the run shutdown path', async () => {
  const me = 'participant'
  for (const action of ['stop', 'close']) {
    const input = { from: { here, me }, ...(action === 'close' ? { stop: true } : {}) }
    for (const reply of [
      await call('local', 'POST', '/sessions/s-mac/' + action, input),
      await call('local', 'POST', '/tasks/tk_fixture/' + action, { me }),
    ]) {
      expect(reply.status).toBe(403)
      expect(reply.message).toMatch(/team run/)
    }
  }
  expect(touched).toEqual([])
})

test('a team member cannot stop work through task send --interrupt either', async () => {
  const text = (me: string) => ({ ...msg, from: { me, here } })
  const path = '/tasks/tk_none/messages'
  const refused = {
    status: 403,
    message: 'During a team run, ask the lead to use agent-team wrap or stop.',
  }
  expect(await call('local', 'POST', '/tasks/tk_none/stop', { me: 'participant' })).toEqual(refused)
  expect(await call('local', 'POST', path, { ...text('participant'), interrupt: true })).toEqual(refused)
  // Other chats and plain texts get past this check.
  expect((await call('local', 'POST', path, text('participant'))).status).toBe(404)
  expect((await call('local', 'POST', path, { ...text('other'), interrupt: true })).status).toBe(404)
})
