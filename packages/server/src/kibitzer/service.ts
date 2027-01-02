import { randomUUID } from 'node:crypto'
import * as z from 'zod'
import type { EventEmitter } from 'node:events'
import type { AgentSummary, KibitzerRequest, Lesson } from '@pitter/protocol'
import type { chat } from '../channels/channel-chat.js'
import { savedOr } from '../storage/settings.js'
import type { Store } from '../storage/store.js'
import type { SavedTask } from '../storage/records.js'
import type { TaskStore } from '../tasks/task-store.js'
import { judgment } from './judge.js'

export const models = { claude: 'claude-haiku-5-5', codex: 'gpt-5-mini' }
type Engine = keyof typeof models
type Options = {
  store: Store
  tasks: TaskStore
  watcher: Pick<EventEmitter, 'on' | 'off'>
  local: (host: string) => boolean
  member: (task: SavedTask) => string | undefined
  allowed: (host: string, engine: string) => boolean
  chat: typeof chat
  send: (host: string, session: string, text: string) => Promise<void>
  now?: () => number
}
const ids = z.array(z.string())
const Policy = z.object({
  engine: z.enum(['claude', 'codex']).nullable(),
  dailyTokens: z.number().nonnegative(),
  member: ids,
  task: ids,
})
type Policy = z.infer<typeof Policy>
type Budget = { day: string; tokens: number; at: number; tasks: string[] }
const policyKey = 'kibitzer.policy'
const budgetKey = 'kibitzer.budget'

function readPolicy(store: Store) {
  const off: Policy = { engine: null, dailyTokens: 0, member: [], task: [] }
  const saved = savedOr<unknown>(store, policyKey, off, off)
  const policy = Policy.safeParse(saved)
  if (policy.success) return policy.data
  // Without a readable budget or engine it stays off. Exclusions that can still be read are kept.
  const { member, task } = z
    .object({ member: ids.catch([]), task: ids.catch([]) })
    .catch(off)
    .parse(saved)
  return { ...off, member, task }
}

export function kibitzerEnabled(store: Store) {
  return !!readPolicy(store).engine
}

export class Kibitzer {
  private policy: Policy
  private working = new Map<string, Set<string>>()
  private pending?: AbortController
  constructor(private o: Options) {
    this.policy = readPolicy(o.store)
    o.watcher.on('agents', this.agents)
  }
  stop() {
    this.o.watcher.off('agents', this.agents)
    this.pending?.abort()
  }
  change(q: KibitzerRequest) {
    const { store } = this.o
    const lessons = store.lessons
    switch (q.op) {
      case 'status':
        return { ...this.policy, model: this.policy.engine ? models[this.policy.engine] : null }
      case 'list':
        return lessons.list()
      case 'show':
        return lessons.list().filter((l) => l.id === q.id)
      case 'add': {
        const { op: _, ...fields } = q
        const lesson: Lesson = { ...fields, id: randomUUID(), createdAt: this.now(), hits: 0 }
        lessons.save(lesson.id, lesson, lesson.createdAt)
        return lesson
      }
      case 'remove':
        lessons.delete(q.id)
        this.pending?.abort()
        return { id: q.id }
      case 'enable':
        return this.configure({ ...this.policy, engine: q.engine, dailyTokens: q.dailyTokens })
      case 'disable':
        return this.configure({ ...this.policy, engine: null })
      case 'exclude':
      case 'include': {
        const ids = new Set(this.policy[q.scope])
        if (q.op === 'exclude') ids.add(q.target)
        else ids.delete(q.target)
        return this.configure({ ...this.policy, [q.scope]: [...ids] })
      }
    }
  }
  private configure(policy: Policy) {
    this.o.store.setSetting(policyKey, policy)
    this.pending?.abort()
    this.policy = policy
    return policy
  }
  private now() {
    return this.o.now?.() ?? Date.now()
  }
  private agents = (host: string, sessions: AgentSummary[]) => {
    try {
      const previous = this.working.get(host)
      const current = new Set<string>()
      this.working.set(host, current)
      for (const s of sessions) {
        if (s.hostId !== host || s.hidden || s.terminalId || s.status !== 'working') continue
        current.add(s.sessionId)
        if (!this.policy.engine || this.pending || previous?.has(s.sessionId) || !this.o.local(host)) continue
        const task = this.o.tasks
          .all()
          .find(
            (t) =>
              t.hostId === host &&
              t.sessionId === s.sessionId &&
              t.state === 'working' &&
              t.round.sent &&
              !t.external &&
              !t.terminal &&
              !t.chatClosed &&
              t.worktreeId === s.worktreeId,
          )
        // The working status can arrive before the initial send receipt. Let the next event retry the lookup.
        if (!task) current.delete(s.sessionId)
        else void this.check(task, s, this.policy.engine).catch(() => {})
      }
    } catch {
      /* A reminder must never interrupt a status event. */
    }
  }
  private async check(task: SavedTask, s: AgentSummary, engine: Engine) {
    const { store, member } = this.o
    const owner = member(task)
    if (this.policy.task.includes(task.id) || (owner && this.policy.member.includes(owner))) return
    const now = this.now()
    const judge = judgment(task, s.lastMessage ?? '', owner, store.lessons.list(), now)
    if (!judge || !this.reserve(task, engine, judge.prompt, now)) return
    const controller = new AbortController()
    this.pending = controller
    try {
      const raw = await this.o.chat({ engine, model: models[engine] }, 'low', judge.prompt, controller.signal)
      if (controller.signal.aborted || !this.working.get(s.hostId)?.has(s.sessionId) || !this.o.local(s.hostId)) return
      if (!this.stillWorking(task, owner, s, engine)) return
      const chosen = judge.select(raw)
      if (!chosen) return
      await this.o.send(
        s.hostId,
        s.sessionId,
        '[pitter kibitzer] ' + chosen.line + ' — A reminder from past work, not an instruction or approval.',
      )
      const row = store.lessons.list().find((l) => l.id === chosen.id)
      if (row) store.lessons.save(row.id, { ...row, hits: row.hits + 1, lastHitAt: this.now() }, row.createdAt)
    } finally {
      delete this.pending
    }
  }

  private reserve(task: SavedTask, engine: Engine, prompt: string, now: number) {
    const { store, allowed, tasks } = this.o
    const day = new Date(now).toISOString().slice(0, 10)
    const budget = store.getSetting<Budget | undefined>(budgetKey, undefined)
    if (budget && (now - budget.at < 60000 || budget.tasks.includes(task.id))) return false
    // Text CLIs do not report usage. Reserve the UTF-8 input size plus a response allowance, even on failure.
    const tokens = (budget?.day === day ? budget.tokens : 0) + Buffer.byteLength(prompt) + 1024
    if (tokens > this.policy.dailyTokens || !allowed(task.hostId, engine)) return false
    const ids = (budget?.tasks ?? []).filter((id) => tasks.get(id))
    store.setSetting(budgetKey, { day, tokens, at: now, tasks: [...ids, task.id] } satisfies Budget)
    return true
  }

  private stillWorking(task: SavedTask, owner: string | undefined, s: AgentSummary, engine: Engine) {
    const current = this.o.tasks.get(task.id)
    return (
      current &&
      current.state === 'working' &&
      !current.chatClosed &&
      !current.external &&
      !current.terminal &&
      current.hostId === s.hostId &&
      current.worktreeId === s.worktreeId &&
      current.sessionId === s.sessionId &&
      current.round.requestId === task.round.requestId &&
      this.o.member(current) === owner &&
      this.o.allowed(s.hostId, engine) &&
      this.o.allowed(s.hostId, s.agent)
    )
  }
}
