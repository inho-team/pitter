import { LookupError } from '../src/shared/errors.js'
import type { LocalSessionPort } from '../src/hosts/local-session-port.js'
import type { LocalProjects } from '../src/projects/local-projects.js'
import type { CliTaskStart } from '@pitter/protocol'
import { CliMessages, senderLine } from '../src/callers/cli-messages.js'
import { CliTasks } from '../src/tasks/cli-tasks.js'
import { TaskStore, taskView } from '../src/tasks/task-store.js'
import { chainStatus } from '../src/tasks/task-chain.js'
import { type SavedTask } from '../src/storage/records.js'
import { agent, at as folder, rig, wt, type Fake } from './cli-fixture.js'

export const uuid = (n: number) => `7d0e1c2a-0000-4000-8000-${String(n).padStart(12, '0')}`
export const ID = uuid(1)
export const TASK = `tk_${ID}`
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
export const lost = (operation: string) => new LookupError(504, operation + ' could not be confirmed.')

export async function setup(
  list: Fake[] = [mac()],
  over: Partial<Omit<LocalSessionPort, 'create'>> & { create?: LocalProjects['create'] } = {},
) {
  const made: object[] = []
  const chats: { host: number; sessionId: string; worktreeId: string; agent: string; model?: string }[] = []
  const sent: { host: number; id: string; text: string; requestId: string }[] = []
  const t = await rig(list, 50)
  const { create, ...sessionOptions } = over
  const ensure = t.sessions.ensureAutomation
  t.sessions.ensureAutomation = async ({ hostId, permissionMode, ...a }) => {
    const host = t.ids.indexOf(hostId)
    if (!chats.some((c) => c.host === host && c.sessionId === a.sessionId)) chats.push({ host, ...a })
    return ensure({ hostId, permissionMode, ...a })
  }
  t.sessions.submitAutomation = async ({ hostId, sessionId, text, requestId }) => {
    sent.push({ host: t.ids.indexOf(hostId), id: sessionId, text, requestId })
    return { sessionId, status: 'submitted' }
  }
  Object.assign(t.sessions, sessionOptions)
  for (const [host, project] of t.projects.entries()) {
    project.create =
      create ??
      (async (a) => {
        made.push({ host, ...a })
        return { worktreeId: 'r1::/p/' + a.name, branch: a.name, setupSkipped: true, baseChanged: false }
      })
  }
  const checked: string[] = []
  /** Whether the fake watcher confirms a stop, and whether it says a waiting text is left. */
  const halts = { confirm: true, queued: false }
  const build = () => {
    const saved = new TaskStore(t.store)
    const messages = new CliMessages(t.hosts, t.lookup, (l) => t.logs.push(l))
    const view = (x: SavedTask) => taskView(x, 'mac', 'ok', chainStatus(saved, x))
    const watch = {
      check: (id: string) => void checked.push(id),
      halt: async (id: string, cancel: () => Promise<void>) => {
        await cancel()
        if (!halts.confirm) return { outcome: 'unconfirmed' as const, queued: false }
        saved.update(id, { state: 'halted' })
        return { outcome: 'halted' as const, queued: halts.queued }
      },
      view,
      wait: async (id: string) => ({ task: view(saved.get(id)!), timedOut: true }),
    }
    return { saved, tasks: new CliTasks(t.hosts, t.lookup, messages, saved, watch) }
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
export function efforts() {
  return { models: async () => [NO_EFFORT] }
}
export const withEffort = (e: ReturnType<typeof efforts>, list?: Fake[]) => setup(list, e)
