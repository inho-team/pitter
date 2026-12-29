import { EventEmitter } from 'node:events'
import type { HostSummary, AgentSummary } from '@pitter/protocol'
import { LocalProjects } from '../src/projects/local-projects.js'
import { LocalSessions } from '../src/agents/local-session.js'
import type { AutomationResult, LocalSessionPort } from '../src/hosts/local-session-port.js'
import { tempStore } from './temp-store.js'
import { TaskStore } from '../src/tasks/task-store.js'
import { type SavedTask } from '../src/storage/records.js'
import { newsText } from '../src/tasks/task-text.js'
import { TaskWatch } from '../src/tasks/task-watch.js'
import { agent, cleanup } from './cli-fixture.js'

const KID = 'krill-1'
export type Turn = AutomationResult['status']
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
export function setup(tasks: SavedTask[] = [saved()]) {
  const store = tempStore()
  const projects = new LocalProjects(store, () => {})
  const first = new TaskStore(store)
  for (const t of tasks) first.save(t)
  const kid = agent({ sessionId: KID, status: 'working', updatedAt: 1 })
  const boss = agent({ sessionId: 'boss', status: 'idle' })
  const hosts: HostSummary[] = [
    { id: 'mac', name: 'Mac', isLocal: true, state: 'connected' },
    { id: 'mini', name: 'Mini', isLocal: false, state: 'connected' },
  ]
  const w = {
    now: 1_000_000,
    hosts,
    open: { mac: [boss], mini: [kid] } as Record<string, AgentSummary[]>,
    turn: 'turn_running' as Turn,
    answer: '',
    sessionId: KID,
    send: (async () => undefined) as (text: string) => Promise<unknown>,
  }
  const sent: { to: string; text: string; requestId: string }[] = []
  const asks: string[] = []
  const logs: string[] = []
  const sessions: LocalSessionPort = new LocalSessions({ store, providers: [], resolve: (_, id) => projects.root(id) })
  sessions.list = (id) => w.open[id] ?? []
  sessions.waitAutomation = async (a) => {
    asks.push(a.requestId)
    return { sessionId: w.sessionId, status: w.turn, text: w.answer }
  }
  sessions.submitAutomation = async (a) => {
    sent.push({ to: a.sessionId, text: a.text, requestId: a.requestId })
    await w.send(a.text)
    return { sessionId: a.sessionId, status: 'queued' }
  }
  const build = () => {
    const list = new TaskStore(store, () => w.now)
    const watch = new TaskWatch({
      tasks: list,
      hosts: {
        summaries: () => w.hosts,
        localSessions: sessions,
        localProjects: () => projects,
      },
      watcher: new EventEmitter(),
      now: () => w.now,
      sleep: async (ms) => void (w.now += ms),
      log: (l) => logs.push(l),
    })
    cleanup.push(() => watch.stop())
    return { list, watch }
  }
  let { list, watch } = build()
  const set = (over: Partial<AgentSummary>) => {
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
    finish: (text: string) => {
      set({ status: 'idle' })
      w.answer = text
      w.turn = 'done'
    },
    restart: () => {
      watch.stop()
      ;({ list, watch } = build())
    },
  }
}

export const text = (state: SavedTask['state'], answer: string | null) =>
  newsText({ id: 'tk_1', title: 'Title', state, host: 'Mini', worktreeId: 'r1::/m/krill', sessionId: KID, answer }).text
