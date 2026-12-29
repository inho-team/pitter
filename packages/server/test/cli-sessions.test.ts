import { served } from './task-server-fixture.js'
import { randomUUID } from 'node:crypto'
import type { AssistantBinding } from '@pitter/protocol'
import { LookupError } from '../src/shared/errors.js'
import type { LocalSessionPort } from '../src/hosts/local-session-port.js'
import { publicQueue } from '../src/agents/local-queue.js'
import { expect, test } from 'vitest'
import { ChatHalt } from '../src/tasks/chat-halt.js'
import { CliMessages } from '../src/callers/cli-messages.js'
import { CliSessions } from '../src/tasks/cli-sessions.js'
import type { SavedTask } from '../src/storage/records.js'
import { TaskStore } from '../src/tasks/task-store.js'
import { agent, at as folder, down, failure, from as remote, rig, type Fake } from './cli-fixture.js'
const mine = { me: 'me', here: folder('/p/krill/src') }
const NAME = 'mac / krill / main / claude (session me)'
const CLEAR = { working: false, asks: 0, queued: 0 }
async function setup(
  o: { you?: Parameters<typeof agent>[0]; over?: Partial<LocalSessionPort>; mini?: Partial<Fake> } = {},
) {
  const you = agent({ sessionId: 'you', title: 'Work that hit the limit', ...o.you })
  const macs = [agent({ sessionId: 'me', status: 'working' })]
  const minis = [you]
  const w = {
    macs,
    minis,
    after: (() => void (you.status = 'idle')) as () => void,
    load: CLEAR as typeof CLEAR | Error,
    closes: true,
    main: undefined as AssistantBinding | undefined,
    now: 0,
  }
  const did: string[] = []
  const t = await rig(
    [
      { name: 'mac', local: true, agents: macs },
      { name: 'mini', agents: minis, ...o.mini },
    ],
    50,
    {
      stop: ({ sessionId }) => {
        did.push('stop 1 ' + sessionId)
        w.after()
      },
      close: ({ sessionId }) => {
        did.push('close 1 ' + sessionId)
        if (w.closes) minis.length = 0
      },
      snapshot: (hostId, sessionId) => {
        const load = w.load
        if (load instanceof Error) throw load
        return {
          hostId,
          sessionId,
          type: 'agent.snapshot',
          v: 1,
          working: load.working,
          queue: publicQueue({
            paused: true,
            messages: Array.from({ length: load.queued }, (_, i) => ({
              id: String(i),
              version: '1',
              text: 'queued',
              prompt: 'queued',
            })),
          }),
          items: load.asks
            ? [
                {
                  id: 'ask',
                  kind: 'approval',
                  revision: 1,
                  approval: { state: 'pending', options: [], title: 'Approve' },
                },
              ]
            : [],
        }
      },
      ...o.over,
    },
  )
  const messages = new CliMessages(t.hosts, t.lookup, (l) => t.logs.push(l))
  const tasks = new TaskStore(t.store)
  const halts = new ChatHalt({
    hosts: t.hosts,
    now: () => w.now,
    sleep: async (ms) => void (w.now += ms),
  })
  const { hosts, lookup, store } = t
  const sessions = new CliSessions({ hosts, lookup, messages, halts, store, tasks, assistant: () => w.main })
  const local = lookup.local()
  return {
    ...t,
    w,
    you,
    did,
    tasks,
    sessions,
    stop: (id = 'you', by = local, from: typeof mine | { here: typeof mine.here } = mine) =>
      sessions.stop(id, { from }, by),
    close: (stop = false, id = 'you', by = local) => sessions.close(id, { from: mine, stop }, by),
  }
}

test('stop: answers after checking, the chat stays, and who did it is recorded', async () => {
  const t = await setup()
  expect(await t.stop()).toEqual({
    hostId: t.ids[1],
    host: 'mini',
    sessionId: 'you',
    title: 'Work that hit the limit',
    worktreeId: 'r1::/p/krill',
    outcome: 'stopped',
    waited: false,
    queued: 0,
    background: 0,
    ended: 0,
  })
  expect(t.did).toEqual(['stop 1 you'])
  expect(t.sessions.marks('you')).toEqual([{ act: 'stop', done: true, by: NAME, at: expect.any(Number) }])
})

test('does not send a stop to an idle chat and records nothing', async () => {
  const t = await setup({ you: { status: 'idle' } })
  expect((await t.stop()).outcome).toBe('idle')
  expect([t.did, t.sessions.marks('you')]).toEqual([[], []])
})

test('says so when the stop cannot be confirmed, and close --stop does not close either', async () => {
  const t = await setup()
  t.w.after = () => undefined
  expect((await t.stop()).outcome).toBe('unstopped')
  expect((await t.close(true)).outcome).toBe('unstopped')
  expect(t.did).toEqual(['stop 1 you', 'stop 1 you'])
  expect(t.sessions.marks('you').map((m) => m.done)).toEqual([false, false])
})

test('a chat that left the list while stopping counts as stopped only when it is open nowhere', async () => {
  const t = await setup()
  t.w.after = () => void (t.w.minis.length = 0)
  expect((await t.stop()).outcome).toBe('stopped')
})

test('reports remaining messages and unavailable session details', async () => {
  const t = await setup({ you: { status: 'attention' } })
  t.w.load = { ...CLEAR, queued: 2 }
  expect(await t.stop()).toMatchObject({ outcome: 'stopped', waited: true, queued: 2, background: 0 })
  const u = await setup()
  u.w.load = new Error('could not read')
  expect(await u.stop()).toMatchObject({ outcome: 'stopped', queued: null, background: null, ended: null })
})

test('a chat still marked waiting counts as stopped only when there is neither a running turn nor a question', async () => {
  for (const [load, outcome] of [
    [CLEAR, 'stopped'],
    [{ ...CLEAR, asks: 1 }, 'unstopped'],
    [{ ...CLEAR, working: true }, 'unstopped'],
  ] as const) {
    const t = await setup({ you: { status: 'attention' } })
    t.w.after = () => undefined
    t.w.load = load
    expect((await t.stop()).outcome, JSON.stringify(load)).toBe(outcome)
  }
})

test('closes an idle chat', async () => {
  const t = await setup({ you: { status: 'idle' } })
  t.w.load = { ...CLEAR, queued: 1 }
  expect(await t.close()).toMatchObject({ outcome: 'closed', queued: 1, worktreeId: 'r1::/p/krill' })
  expect(t.did).toEqual(['close 1 you'])
  expect(t.sessions.marks('you')).toMatchObject([{ act: 'close', done: true, by: NAME }])
})

test('does not close while working, while waiting for a person', async () => {
  for (const [you, load, why] of [
    [{ status: 'working' }, CLEAR, 'It is still working'],
    [{ status: 'attention' }, CLEAR, 'The chat is waiting for a person to answer (an approval or a question)'],
  ] as const) {
    const t = await setup({ you })
    t.w.load = load
    const e = await failure(t.close())
    expect(e.status).toBe(400)
    expect(e.message).toContain(why)
    expect(e.message).toContain('--stop')
    expect([t.did, t.sessions.marks('you')]).toEqual([[], []])
  }
})

test('with --stop, closes after confirming the stop', async () => {
  const t = await setup({ you: { status: 'attention' } })
  expect(await t.close(true)).toMatchObject({ outcome: 'closed', waited: true })
  expect(t.did).toEqual(['stop 1 you', 'close 1 you'])
  expect(t.sessions.marks('you').map((m) => [m.act, m.done])).toEqual([
    ['stop', true],
    ['close', true],
  ])
})

test('says so when the close cannot be confirmed', async () => {
  const t = await setup({ you: { status: 'idle' } })
  t.w.closes = false
  expect((await t.close()).outcome).toBe('unclosed')
  expect(t.sessions.marks('you')).toMatchObject([{ act: 'close', done: false }])
})

test('says so for a chat already closed, and answers missing for an unknown chat and for a stop', async () => {
  const t = await setup({ you: { status: 'idle' } })
  expect((await t.close()).outcome).toBe('closed')
  expect(await t.close()).toMatchObject({ host: 'mini', outcome: 'already' })
  expect((await failure(t.stop())).status).toBe(404)
  expect((await failure(t.close(false, 'none'))).status).toBe(404)
  expect(t.did).toEqual(['close 1 you'])
})

test('cannot stop or close itself or the main assistant chat', async () => {
  const t = await setup()
  expect((await failure(t.stop('me'))).message).toContain('yourself')
  expect((await failure(t.close(true, 'me'))).message).toContain('yourself')
  t.w.main = { hostId: t.ids[1]!, worktreeId: 'w', sessionId: 'you' }
  expect((await failure(t.stop())).message).toContain('main conversation')
  expect((await failure(t.close(true))).message).toContain('main conversation')
  expect(t.did).toEqual([])
})

test('a device without permission writes only to chats on its own device', async () => {
  const t = await setup()
  t.w.macs.push(agent({ sessionId: 'far' }))
  const by = remote(t.ids[1]!)
  for (const act of [() => t.stop('far', by), () => t.close(true, 'far', by)])
    expect((await failure(act())).status).toBe(403)
  expect(t.did).toEqual([])
  expect((await t.stop('you', by)).outcome).toBe('stopped')
  t.w.after = () => void (t.w.macs[1]!.status = 'idle')
  expect((await t.stop('far', remote(t.ids[1]!, true))).outcome).toBe('stopped')
})

test('does not pick one when it is on several devices, and does not send to a disconnected device', async () => {
  const t = await setup()
  t.w.macs.push(agent({ sessionId: 'you' }))
  expect((await failure(t.stop())).message).toContain('--host')
  const u = await setup({ mini: { state: down } })
  expect((await failure(u.stop())).status).toBe(404)
  expect([t.did, u.did]).toEqual([[], []])
})

test('deletes the record when it certainly was not sent, and keeps it when unknown', async () => {
  for (const [e, status, marks] of [
    [new Error('not allowed'), 502, 0],
    [new LookupError(504, 'Unable to confirm'), 504, 1],
  ] as const) {
    const t = await setup({
      over: {
        stop: () => {
          throw e
        },
      },
    })
    expect((await failure(t.stop())).status).toBe(status)
    expect(t.sessions.marks('you')).toHaveLength(marks)
  }
})

const task = (hostId: string, owner: SavedTask['owner'], state: SavedTask['state']): SavedTask => ({
  id: 'tk_1',
  title: 'Task',
  agent: 'claude',
  state,
  owner,
  hostId,
  worktreeId: 'w',
  sessionId: 'you',
  round: { requestId: 'q', text: '', sent: true },
  input: '',
  told: null,
  news: null,
  createdAt: 1,
  updatedAt: 1,
})

test('the chat of work it handed out goes through the task command, and a close is recorded in the task too', async () => {
  const t = await setup()
  t.tasks.save(task(t.ids[1]!, { hostId: t.ids[0], sessionId: 'me', chat: true }, 'working'))
  expect((await failure(t.stop())).message).toContain('pitter task stop tk_1')
  expect((await failure(t.close(true))).message).toContain('pitter task close tk_1')
  expect(t.did).toEqual([])
  t.tasks.update('tk_1', { owner: { hostId: t.ids[0], sessionId: 'boss', chat: true } })
  expect((await t.close(true)).outcome).toBe('closed')
  expect(t.tasks.get('tk_1')!.chatClosed).toBe(true)
})

test('routes: stops and closes by command, and looking up a closed chat answers who closed it', async () => {
  const t = await served(randomUUID())
  const call = (path: string, body?: object) => t.ask(body ? 'POST' : 'GET', '/sessions/you' + path, body)
  const from = { here: mine.here }
  expect((await call('/stop', { from, all: true })).status).toBe(400)
  expect(await call('/stop', { from })).toMatchObject({ status: 200, body: { halt: { outcome: 'idle' } } })
  expect(await call('')).toMatchObject({ status: 200, body: { marks: [] } })
  expect(await call('/close', { from, stop: false })).toMatchObject({ body: { halt: { outcome: 'closed' } } })
  const gone = await call('')
  expect(gone.status).toBe(404)
  expect(gone.body.message).toMatch(/^No such session: you\. Last record: \d{4}-\d\d-\d\d \d\d:\d\d Closed: /)
})
