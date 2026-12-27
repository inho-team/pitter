import { EventEmitter } from 'node:events'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type OpenAgent, type ReadEntry, type WaitResult } from '../src/orca/client.js'
import type { HostSummary } from '@pitter/protocol'
import { openStore } from '../src/storage/store.js'
import { TaskStore } from '../src/tasks/task-store.js'
import { type SavedTask } from '../src/storage/records.js'
import { newsText } from '../src/tasks/task-text.js'
import { TaskWatch } from '../src/tasks/task-watch.js'
import { agent, cleanup } from './cli-fixture.js'

const KID = 'krill-1'
export const done: WaitResult = { status: 'done', outcome: 'success', shared: false }
export const saved = (over: Partial<SavedTask> = {}): SavedTask => ({
  id: 'tk_1',
  title: 'Title',
  agent: 'codex',
  state: 'working',
  owner: { hostId: 'mac', sessionId: 'boss', chat: true },
  hostId: 'mini',
  worktreeId: 'r1::/m/krill',
  sessionId: KID,
  round: { requestId: 'q1', text: 'First text', sent: true },
  input: '',
  told: null,
  news: null,
  createdAt: 1,
  updatedAt: 1,
  ...over,
})
export const said = (text: string): ReadEntry => ({ kind: 'message', role: 'assistant', text, shortened: false })
export const asked = (text = 'First text'): ReadEntry => ({ kind: 'message', role: 'user', text, shortened: false })

/** boss on the Mac handed work to krill-1 on the remote Mac. Change the values and call sweep. */
export function setup(tasks: SavedTask[] = [saved()]) {
  const store = openStore(mkdtempSync(join(tmpdir(), 'krill-task-')))
  cleanup.push(() => store.close())
  const first = new TaskStore(store)
  for (const t of tasks) first.save(t)
  const kid = agent({ sessionId: KID, status: 'working', updatedAt: 1 })
  const boss = agent({ sessionId: 'boss', status: 'idle' })
  const w = {
    now: 1_000_000,
    hosts: [
      { id: 'mac', name: 'Mac', state: 'connected' },
      { id: 'mini', name: 'Mini', state: 'connected' },
    ] as HostSummary[],
    open: { mac: [boss], mini: [kid] } as Record<string, OpenAgent[]>,
    truncated: false,
    listFails: false,
    ready: true,
    /** The number of places where it is open when orca is asked directly, even if it is not in the list. */
    places: 0 as number | Error,
    turn: done as WaitResult,
    entries: [asked(), said('not yet')] as ReadEntry[],
    send: (async () => undefined) as (text: string) => Promise<unknown>,
  }
  const sent: { to: string; text: string; requestId: string }[] = []
  const asks: string[] = []
  const logs: string[] = []
  let reads = 0
  const build = () => {
    const list = new TaskStore(store, () => w.now)
    const watch = new TaskWatch({
      tasks: list,
      hosts: {
        summaries: () => w.hosts,
        connection: (id: string) => ({ id }) as never,
        openAgents: async (id: string) => {
          if (w.listFails) throw new Error('ws://secret')
          return { agents: w.open[id]!, truncated: w.truncated }
        },
      },
      watcher: Object.assign(new EventEmitter(), { find: () => undefined, ready: () => w.ready }),
      deps: {
        waitForAgent: async (_c, a) => {
          asks.push(a.requestId)
          return w.turn
        },
        agentLoad: async () => ({ working: null, asks: null, queued: null, background: null }),
        agentPlaces: async () => {
          if (w.places instanceof Error) throw w.places
          return w.places
        },
        readAgent: async () => {
          reads++
          return { kind: 'chat', entries: w.entries, limited: false }
        },
        sendToAgent: async (_c, a) => {
          sent.push({ to: a.id, text: a.text, requestId: a.requestId })
          await w.send(a.text)
          return { sessionId: a.id, delivery: 'queued' }
        },
      },
      now: () => w.now,
      sleep: async (ms) => void (w.now += ms),
      log: (l) => logs.push(l),
    })
    cleanup.push(() => watch.stop())
    return { list, watch }
  }
  let { list, watch } = build()
  const set = (over: Partial<OpenAgent>) => {
    kid.updatedAt++
    Object.assign(kid, over)
  }
  return {
    w,
    sent,
    asks,
    logs,
    kid,
    boss,
    set,
    reads: () => reads,
    get: (id = 'tk_1') => list.get(id)!,
    list: () => list,
    watch: () => watch,
    view: (id = 'tk_1') => watch.view(list.get(id)!),
    sweep: async (n = 1) => {
      for (let i = 0; i < n; i++) await watch.sweep()
    },
    /** Sweeps enough times to confirm that it is closed. */
    gone: async () => {
      await watch.sweep()
      w.now += 11_000
      await watch.sweep()
    },
    /** Finishes answering and goes idle. */
    finish: (text: string, ask = 'First text') => {
      set({ status: 'idle' })
      w.entries = [asked(ask), said(text)]
    },
    restart: () => {
      watch.stop()
      ;({ list, watch } = build())
    },
  }
}

export const text = (state: SavedTask['state'], answer: string | null) =>
  newsText({ id: 'tk_1', title: 'Title', state, host: 'Mini', worktreeId: 'r1::/m/krill', sessionId: KID, answer }).text
