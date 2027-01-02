import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { AgentActivity, PROMPT_START_MS } from '../src/agent-activity.js'
import { AgentStatus, type SavedStatus, type StatusReport } from '../src/program-status.js'
import { Session } from '../src/protocol.js'
import { SessionManager } from '../src/session-manager.js'
import type { SavedSession } from '../src/session-types.js'

const HOST = 901
const PID = 123
const PTY = 1
const holder = Object.assign(new EventEmitter(), {
  hello: { pid: HOST, sessions: [] as object[], exitedSessions: [], nextPtyId: PTY, holder: true },
  outputBytes: 0,
  write: vi.fn(),
  async call({ op }: { op: string }) {
    if (op === 'spawn') return { pid: PID }
    if (op === 'getReplayBuffer') return { dataBase64: '', truncated: false, total: this.outputBytes }
    return {}
  },
})
vi.mock('../src/host/generations.js', () => ({
  Generations: class {
    hosts = new Map([[HOST, holder]])
    constructor(_options: unknown, watch: (host: typeof holder) => void) {
      watch(holder)
    }
    async open() {}
    async drain() {}
    async active() {
      return holder
    }
    destroy() {
      holder.removeAllListeners()
    }
  },
}))

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const clean of cleanups.splice(0)) clean()
  holder.hello.sessions = []
  holder.hello.nextPtyId = PTY
  holder.outputBytes = 0
  holder.write.mockClear()
  vi.useRealTimers()
})

type State = StatusReport['state'] | StatusReport
function follow(restored?: SavedStatus, saved: Pick<SavedSession, 'completionSeq' | 'resume'> = {}) {
  const status = new AgentStatus(restored)
  const activity = new AgentActivity(saved)
  activity.observe(status)
  const report = (...states: State[]) => {
    for (const s of states) {
      status.apply(typeof s === 'string' ? { state: s } : s, 1)
      activity.observe(status)
    }
  }
  return { status, activity, saved, report }
}

test.each<[string, State[], number]>([
  ['idle, working, idle', ['idle', 'working', 'idle'], 1],
  ['working, then done and idle', ['working', 'done', 'idle'], 1],
  ['two turns', ['working', 'idle', 'working', 'done'], 2],
  ['an approval in the middle of a turn', ['working', 'blocked', 'working', 'idle'], 1],
  [
    'a child that finishes after the agent',
    ['working', { state: 'working', id: 'a' }, 'done', { state: 'done', id: 'a' }],
    1,
  ],
  ['a start', ['idle'], 0],
  ['working that only changes its text', ['working', { state: 'working', msg: 'reading' }], 0],
  ['an approval that is pending', ['idle', 'working', 'blocked'], 0],
  ['a question dismissed without more work', ['working', 'blocked', 'idle'], 0],
  ['an error', ['working', 'error', 'idle'], 0],
  ['a program that exits while working', ['working', 'clear', 'idle'], 0],
  ['only a child that worked', ['idle', { state: 'working', id: 'startup' }, { state: 'clear', id: 'startup' }], 0],
])('completions: %s', (_name, states, expected) => {
  const t = follow()
  t.report(...states)
  expect(t.saved.completionSeq).toBe(expected)
})

test('a restored status is where counting starts, not a completion', () => {
  const idle = follow({ root: { state: 'idle', at: 1 } }, { completionSeq: 4 })
  idle.report('idle')
  expect(idle.saved.completionSeq).toBe(4)
  const working = follow({ root: { state: 'working', at: 1 } }, { completionSeq: 4 })
  expect(working.saved.completionSeq).toBe(4)
  working.report('idle')
  expect(working.saved.completionSeq).toBe(5)
})

test('switching conversations is not a completion, but learning the id of a new one mid-turn is fine', () => {
  const t = follow(undefined, {})
  t.report('working')
  t.saved.resume = ['codex', 'resume', 'first']
  t.report('idle')
  expect(t.saved.completionSeq).toBe(1)
  t.report('working')
  t.saved.resume = ['codex', 'resume', 'second']
  t.report('idle')
  expect(t.saved.completionSeq).toBe(1)
  t.report('working', 'idle')
  expect(t.saved.completionSeq).toBe(2)
})

describe('after a prompt is submitted', { concurrent: false }, () => {
  async function result(states: State[], after: State[], wait = PROMPT_START_MS) {
    vi.useFakeTimers()
    const t = follow()
    t.report(...states)
    const start = t.activity.promptStart()
    let settled: string | undefined
    void start.then((r) => (settled = r))
    t.report(...after)
    await vi.advanceTimersByTimeAsync(wait)
    return { ...t, settled }
  }

  test.each<State>(['working', 'blocked'])('%s means that it started', async (state) => {
    expect((await result(['idle'], [state], 0)).settled).toBe('started')
    expect(vi.getTimerCount()).toBe(0)
  })

  test('a turn that is over before anyone looks still counts as started', async () => {
    const t = await result(['idle'], ['working', 'idle'], 0)
    expect([t.settled, t.saved.completionSeq]).toEqual(['started', 1])
  })

  test.each<State>(['idle', 'done'])(
    '%s with no response for five seconds is stalled, never earlier',
    async (state) => {
      expect((await result([state], [state], PROMPT_START_MS - 1)).settled).toBeUndefined()
      const t = await result([state], [state])
      expect([t.settled, t.saved.completionSeq]).toEqual(['stalled', 0])
    },
  )

  test('an agent that reports no status is not called stalled', async () => {
    expect((await result([], [], 0)).settled).toBe('unknown')
  })

  test('a terminal that ends stops the wait', async () => {
    vi.useFakeTimers()
    const t = follow({ root: { state: 'idle', at: 1 } })
    const start = t.activity.promptStart()
    t.activity.end()
    expect(await start).toBe('ended')
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('in a terminal', { concurrent: false }, () => {
  async function terminal() {
    const dir = mkdtempSync(join(tmpdir(), 'activity-test-'))
    const open = async () => {
      const manager = await SessionManager.open({
        dir,
        binary: 'unused',
        readForeground: async () => null,
        onHostLost: () => {},
      })
      cleanups.unshift(() => manager.destroy())
      return manager
    }
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
    const manager = await open()
    const { id } = await manager.create({ cwd: dir, cols: 80, rows: 24, shell: { file: '/bin/sh', args: [] } })
    const file = join(dir, 'sessions', id, 'session.json')
    const report = async (to: SessionManager, ...states: string[]) => {
      const bytes = Buffer.from(states.map((s) => `\x1b]7501;state=${s}\x07`).join(''))
      holder.outputBytes += bytes.length
      holder.emit('data', PTY, bytes)
      await to.history(id, 1)
    }
    const reopen = async (from: SessionManager) => {
      from.destroy()
      holder.hello.sessions = [{ pid: PID, ptyId: PTY, cols: 80, rows: 24 }]
      const next = await open()
      await next.history(id, 1)
      return next
    }
    const stored = () => JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    return { manager, id, file, report, reopen, stored }
  }
  const seq = (manager: SessionManager) => manager.list()[0]!.completionSeq

  test('the count is listed, saved, and unchanged by viewing, resizing and restarting', async () => {
    const t = await terminal()
    expect(seq(t.manager)).toBe(0)
    await t.report(t.manager, 'idle', 'working', 'idle')
    expect(seq(t.manager)).toBe(1)
    expect(Session.parse(t.manager.list()[0]).completionSeq).toBe(1)
    const nothing = () => undefined
    const detach = await t.manager.attach(t.id, { snapshot: nothing, data: nothing, resize: nothing, exit: nothing })
    await t.manager.resize(t.id, 90, 30)
    detach()
    expect(seq(t.manager)).toBe(1)

    // Closing right after a turn must not wait for the periodic save.
    const next = await t.reopen(t.manager)
    expect([seq(next), next.list()[0]!.agent?.state]).toEqual([1, 'idle'])
    await t.report(next, 'working', 'done')
    expect(seq(next)).toBe(2)
  })

  test('a session saved by an older daemon or with a damaged count starts from zero', async () => {
    const t = await terminal()
    for (const completionSeq of [undefined, -1, 1.5, 'many']) {
      writeFileSync(t.file, JSON.stringify({ ...t.stored(), completionSeq }))
      const next = await t.reopen(t.manager)
      expect(seq(next)).toBe(0)
      next.destroy()
    }
  })

  test('a list from an older daemon has no count, and an unusable count does not hide the terminal', async () => {
    const t = await terminal()
    const { completionSeq: _, ...older } = t.manager.list()[0]!
    expect(Session.parse(older)).not.toHaveProperty('completionSeq')
    expect(Session.parse({ ...older, completionSeq: 'x' }).completionSeq).toBeUndefined()
  })

  test('the submitting key is sent once, and a later report says that the agent started', async () => {
    const t = await terminal()
    await t.report(t.manager, 'idle')
    const start = t.manager.submitPrompt(t.id)
    expect(holder.write).toHaveBeenCalledExactlyOnceWith(PTY, Buffer.from('\r'))
    await t.report(t.manager, 'working', 'idle')
    expect(await start).toBe('started')
  })

  test('a note is not typed into an agent that waits for a person', async () => {
    const t = await terminal()
    await t.report(t.manager, 'blocked')
    t.manager.write(t.id, 'note', 'note')
    expect(holder.write).not.toHaveBeenCalled()
    await t.report(t.manager, 'working')
    t.manager.write(t.id, 'note', 'note')
    expect(holder.write).toHaveBeenCalledExactlyOnceWith(PTY, Buffer.from('note'))
  })
})
