import { activeKey, isolatedKey, teamRunKey as key, removalPending } from '../storage/team-worktrees.js'
import { protectTeamGit, releaseTeamGit, type TeamGit } from './team-git.js'
import { randomUUID } from 'node:crypto'
import { AgentTeamLimits, type AgentTeamRun, type TeamAction, type TeamMember } from '@pitter/protocol'
import type { Store } from '../storage/store.js'
import { LookupError } from '../shared/errors.js'

type Participant = Pick<TeamMember, 'id' | 'session' | 'worktree'> & { isolated?: boolean }
type Action = Exclude<TeamAction, { op: 'start' | 'stop' | 'answer' | 'current' }>
const reject = (message: string): never => {
  throw new LookupError(400, message)
}
function requireTeam(ok: unknown, message = 'Not allowed for this team run.'): asserts ok {
  if (!ok) reject(message)
}
const guards = (id: string) => 'agent-team.git.' + id
const expired = (r: AgentTeamRun, now: number) => now >= r.createdAt + r.limits.maxWallClockMinutes * 60000
const view = (r: AgentTeamRun) => ({
  id: r.id,
  status: r.status,
  createdAt: r.createdAt,
  endedAt: r.endedAt,
  limits: r.limits,
  members: r.members.map(({ id, worktree, turns, accepted }) => ({ id, worktree, turns, accepted })),
  tasks: r.tasks,
})

/** One bounded row per run. BEGIN IMMEDIATE covers the read, claim check and write across connections. */
export class TeamRuns {
  private readonly stopping = new Map<string, Promise<void>>()
  constructor(
    private db: Pick<Store, 'transaction' | 'getSetting' | 'setSetting'>,
    private halt: (host: string, task: string, session: string) => Promise<void>,
    private now: () => number = Date.now,
    private onStopping?: (id: string) => void,
  ) {}
  hasActive() {
    return this.active().length > 0
  }
  private active() {
    return this.db.getSetting<string[]>(activeKey, [])
  }
  private read(id: string) {
    const r = this.db.getSetting<AgentTeamRun | null>(key(id), null)
    if (!r) throw new LookupError(404, 'No such team run.')
    return r
  }
  current(host: string, session: string) {
    for (const id of this.active()) {
      const r = this.read(id)
      if (r.host === host && (r.lead === session || r.members.some((m) => m.session === session))) return r.id
    }
  }
  start(host: string, lead: string, people: Participant[], options: Partial<AgentTeamLimits>, git?: TeamGit) {
    const limits = AgentTeamLimits.parse(options)
    requireTeam(
      people.length > 0 && people.length <= Math.min(limits.maxMembers, limits.maxParallelMembers),
      'Too many active members.',
    )
    const sessions = [lead, ...people.map((m) => m.session)]
    requireTeam(new Set(sessions).size === sessions.length && new Set(people.map((m) => m.id)).size === people.length)
    const run: AgentTeamRun = {
      id: randomUUID(),
      host,
      lead,
      limits,
      members: people.map(({ id, session, worktree }) => ({ id, session, worktree, turns: 0, accepted: false })),
      createdAt: this.now(),
      messages: [],
      tasks: [],
      status: 'running',
    }
    if (git) protectTeamGit(run.id, sessions, git)
    try {
      this.db.transaction(() => {
        if (git) this.db.setSetting(guards(run.id), git.dirs)
        requireTeam(!people.some((m) => removalPending(this.db, host, m.worktree)), 'Worktree removal is in progress.')
        const active = this.active()
        requireTeam(
          active.length < 32 && !sessions.some((s) => this.current(host, s)),
          'An agent already belongs to a run or the run limit was reached.',
        )
        for (const member of people) if (member.isolated) this.db.setSetting(isolatedKey(host, member.worktree), true)
        this.db.setSetting(key(run.id), run)
        this.db.setSetting(activeKey, [...active, run.id])
      })
    } catch (error) {
      if (git) releaseTeamGit(run.id, git.dirs)
      throw error
    }
    return view(run)
  }
  private edit<T>(host: string, id: string, fn: (r: AgentTeamRun) => T, readOnly = false): T {
    if (readOnly) {
      const r = this.read(id)
      requireTeam(r.host === host)
      return fn(r)
    }
    let result!: T
    this.db.transaction(() => {
      const r = this.read(id)
      requireTeam(r.host === host)
      result = fn(r)
      this.db.setSetting(key(id), r)
    })
    return result
  }
  apply(host: string, session: string, a: Action) {
    return this.edit(
      host,
      a.id,
      (r) => {
        const lead = r.lead === session
        const member = r.members.find((m) => m.session === session)
        requireTeam(lead || member)
        if (a.op === 'list') return view(r)
        const now = this.now()
        requireTeam(
          !expired(r, now) && (r.status === 'running' || r.status === 'waiting'),
          'Team run is ending or stopped.',
        )
        if (a.op === 'wrap') {
          requireTeam(lead && r.status === 'running')
          r.status = 'waiting'
          return view(r)
        }
        if (a.op === 'send' || a.op === 'inbox' || a.op === 'ack') return mailbox(r, member?.id ?? '@lead', a, now)
        return sharedTask(r, member, a, now)
      },
      a.op === 'list' || a.op === 'inbox',
    )
  }
  async answer(host: string, session: string, id: string, accept: boolean) {
    const done = this.edit(host, id, (r) => {
      const m = r.members.find((m) => m.session === session)
      requireTeam(m && r.status === 'waiting' && !expired(r, this.now()))
      if (!accept) {
        r.status = 'running'
        for (const p of r.members) p.accepted = false
        return false
      }
      m.accepted = true
      if (!r.members.every((p) => p.accepted)) return false
      r.status = 'stopping'
      return true
    })
    if (done) await this.finish(host, id)
    return view(this.read(id))
  }
  async stop(host: string, session: string | undefined, id: string) {
    const stopped = this.edit(host, id, (r) => {
      requireTeam(!session || r.lead === session)
      if (r.status === 'stopped') return true
      r.status = 'stopping'
      return false
    })
    if (!stopped) await this.finish(host, id)
    return view(this.read(id))
  }
  private finish(host: string, id: string) {
    const existing = this.stopping.get(id)
    if (existing) return existing
    this.onStopping?.(id)
    const promise = this.haltAll(host, id).finally(() => this.stopping.delete(id))
    this.stopping.set(id, promise)
    return promise
  }
  private async haltAll(host: string, id: string) {
    const results = await Promise.allSettled(this.read(id).members.map((m) => this.halt(host, m.id, m.session)))
    requireTeam(
      results.every((x) => x.status === 'fulfilled'),
      'Unable to confirm all stops. Retrying.',
    )
    this.edit(host, id, (r) => {
      const dirs = this.db.getSetting<string[]>(guards(id), [])
      releaseTeamGit(id, dirs)
      if (dirs.length) this.db.setSetting(guards(id), [])
      r.status = 'stopped'
      r.endedAt = this.now()
      r.messages = []
      this.db.setSetting(
        activeKey,
        this.active().filter((i) => i !== id),
      )
    })
  }
  async sweep(all = false) {
    await Promise.allSettled(
      this.active().map(async (id) => {
        const r = this.read(id)
        if (all || r.status === 'stopping' || expired(r, this.now())) await this.stop(r.host, undefined, id)
      }),
    )
  }
}

function mailbox(r: AgentTeamRun, who: string, a: Extract<Action, { op: 'inbox' | 'ack' | 'send' }>, now: number) {
  const lead = who === '@lead'
  if (a.op === 'inbox') return r.messages.filter((m) => m.pending.includes(who)).map(({ pending: _pending, ...m }) => m)
  if (a.op === 'ack') {
    const msg = r.messages.find((m) => m.seq === a.seq)
    requireTeam(msg && msg.pending.includes(who))
    msg.pending = msg.pending.filter((id) => id !== who)
    if (!msg.pending.length) msg.body = ''
    return { seq: a.seq }
  }
  if (a.op === 'send') {
    const ids = r.members.map((m) => m.id)
    requireTeam(a.to !== who && (a.to === '@all' ? lead : a.to === '@lead' || ids.includes(a.to)))
    const pending = a.to === '@all' ? ids : [a.to]
    const size = Buffer.byteLength(a.body)
    requireTeam(
      size <= r.limits.messagePayloadMaxBytes && r.messages.length < r.limits.maxMessagesPerRun,
      'Message limit reached.',
    )
    for (const id of pending) {
      const unread = r.messages.reduce((n, m) => n + (m.pending.includes(id) ? Buffer.byteLength(m.body) : 0), 0)
      requireTeam(unread + size <= r.limits.recipientUnreadMaxBytes, 'Recipient inbox is full.')
    }
    const seq = r.messages.length + 1
    r.messages.push({ seq, from: who, to: a.to, body: a.body, pending, createdAt: now })
    return { seq }
  }
}
function sharedTask(
  r: AgentTeamRun,
  member: TeamMember | undefined,
  a: Extract<Action, { op: 'create' | 'claim' | 'update' }>,
  now: number,
) {
  const lead = !member
  if (a.op === 'create') {
    requireTeam(
      lead &&
        r.status === 'running' &&
        r.tasks.length < 100 &&
        Buffer.byteLength(a.body) <= r.limits.messagePayloadMaxBytes,
    )
    r.tasks.push({ id: r.tasks.length + 1, title: a.title, body: a.body, state: 'open' })
    return r.tasks.at(-1)
  }
  const task = r.tasks.find((t) => t.id === a.task)
  requireTeam(member && task)
  const who = member.id
  if (a.op === 'claim') {
    requireTeam(r.status === 'running' && (task.state === 'open' || task.state === 'released'), 'Task is not open.')
    requireTeam(member.turns < r.limits.maxMemberTurns, 'Member turn limit reached.')
    requireTeam(
      !r.tasks.some((t) => t.claimedBy === who && t.state === 'claimed'),
      'Finish or release the current task first.',
    )
    member.turns++
    task.state = 'claimed'
    task.claimedBy = who
    task.claimedAt = now
  } else {
    requireTeam(task.state === 'claimed' && task.claimedBy === who)
    task.state = a.state
    if (a.state === 'released') {
      delete task.claimedBy
      delete task.claimedAt
    } else if (a.result) {
      requireTeam(Buffer.byteLength(a.result) <= r.limits.messagePayloadMaxBytes)
      task.result = a.result
    }
  }
  return task
}
