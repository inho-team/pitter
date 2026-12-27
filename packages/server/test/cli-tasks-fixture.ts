import { OrcaRpcError, SendOutcomeUnknown } from '../src/orca/client.js'
import type { CliTaskStart } from '@pitter/protocol'
import { CliMessages, senderLine } from '../src/callers/cli-messages.js'
import { CliTasks } from '../src/tasks/cli-tasks.js'
import type { OrcaDeps } from '../src/orca/orca-deps.js'
import { TaskStore, taskView } from '../src/tasks/task-store.js'
import { type SavedTask } from '../src/storage/records.js'
import { agent, at as folder, rig, wt, type Fake } from './cli-fixture.js'

export const uuid = (n: number) => `7d0e1c2a-0000-4000-8000-${String(n).padStart(12, '0')}`
export const ID = uuid(1)
export const TASK = `tk_${ID}`
const index = (conn: unknown) => Number((conn as { endpoint: string }).endpoint.split('/').at(-1))
export const me = agent({ sessionId: 'me' })
export const mac = (over: Partial<Fake> = {}): Fake => ({
  name: 'mac',
  local: true,
  agents: [me],
  worktrees: [wt('/p/krill', { isMain: true, branch: 'feat' })],
  ...over,
})
export const mini = (over: Partial<Fake> = {}): Fake => ({ name: 'mini', worktrees: [wt('/m/krill')], ...over })
export const q: CliTaskStart = {
  requestId: ID,
  title: 'secret title',
  body: 'secret body',
  agent: 'codex',
  from: { me: 'me', here: folder('/p/krill/src') },
}
export const fresh = { ...q, fresh: { name: 'fix-login' } }
export const sender = senderLine({ host: 'mac', repo: 'krill', branch: 'feat', agent: 'claude', sessionId: 'me' })
export const lost = (method: string) => new SendOutcomeUnknown(method, new Error('ws://secret-address'))
const missing = async () => {
  throw new OrcaRpcError('agent.show', 'agent_unknown', 'none')
}

/** Collects the worktrees and chats created and the texts sent. A chat is open only once it is created. */
export async function setup(list: Fake[] = [mac()], over: Partial<OrcaDeps> = {}) {
  const made: object[] = []
  const chats: { host: number; sessionId: string; worktreeId: string; agent: string; model?: string }[] = []
  const sent: { host: number; id: string; text: string; requestId: string }[] = []
  const t = await rig(list, 50, {
    agentRoot: async (_c, id) => {
      if (id.startsWith('krill-') && !chats.some((c) => c.sessionId === id)) return await missing()
      return id
    },
    createWorktree: async (c, a) => {
      made.push({ host: index(c), ...a })
      return { id: `r1::/p/${a.name}`, branch: a.name, path: `/p/${a.name}`, setupSkipped: false, baseChanged: false }
    },
    createEmptyAgentSession: async (c, a) => void chats.push({ host: index(c), ...a }),
    sendToAgent: async (c, a) => {
      sent.push({ host: index(c), ...a })
      return { sessionId: a.id, delivery: 'submitted' }
    },
    ...over,
  })
  const checked: string[] = []
  /** Whether the fake watcher confirms a stop, and whether it says a waiting text is left. */
  const halts = { confirm: true, queued: false }
  const build = () => {
    const saved = new TaskStore(t.store)
    const messages = new CliMessages(t.hosts, t.lookup, t.deps, (l) => t.logs.push(l))
    const watch = {
      check: (id: string) => void checked.push(id),
      halt: async (id: string, cancel: () => Promise<void>) => {
        await cancel()
        if (!halts.confirm) return { outcome: 'unconfirmed' as const, queued: false }
        saved.update(id, { state: 'halted' })
        return { outcome: 'halted' as const, queued: halts.queued }
      },
      view: (x: SavedTask) => taskView(x, 'mac', 'ok'),
      wait: async (id: string) => ({ task: taskView(saved.get(id)!, 'mac', 'ok'), timedOut: true }),
    }
    return { saved, tasks: new CliTasks(t.hosts, t.lookup, messages, t.deps, saved, watch) }
  }
  const { saved, tasks } = build()
  const start = (x: CliTaskStart = q, by = t.lookup.local()) => tasks.start(x, by)
  return { ...t, made, chats, sent, checked, halts, build, saved, tasks, start }
}

const NO_EFFORT = {
  id: 'm1',
  label: 'm1',
  isDefault: true,
  efforts: [
    { value: 'low', label: 'low' },
    { value: 'high', label: 'high' },
  ],
}
/** An orca that returns the effort given when the chat was created. With ignore it silently drops unknown values as orca does. */
export function efforts(o: { catalog?: boolean; ignore?: boolean } = {}) {
  const closed: string[] = []
  const given = new Map<string, string | undefined>()
  const over: Partial<OrcaDeps> = {
    agentModelCatalog: async () => (o.catalog === false ? [] : [NO_EFFORT]),
    agentOptions: async (_c, id) => ({
      models: [NO_EFFORT],
      current: { model: 'm1', ...(given.get(id) && !o.ignore ? { effort: given.get(id)! } : {}) },
    }),
    closeAgentSession: async (_c, id) => void closed.push(id),
  }
  return { closed, given, over }
}
export const withEffort = async (e: ReturnType<typeof efforts>, list?: Fake[]) => {
  const t = await setup(list, e.over)
  const create = t.deps.createEmptyAgentSession
  t.deps.createEmptyAgentSession = async (c, a) => {
    e.given.set(a.sessionId, a.effort)
    await create(c, a)
  }
  return t
}
