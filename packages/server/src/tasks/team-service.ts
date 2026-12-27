import { TeamTurns } from './team-turns.js'
import type { TeamAction } from '@pitter/protocol'
import type { CliCaller } from '../callers/cli-caller.js'
import type { CliLookup } from '../callers/cli-lookup.js'
import type { HostsService } from '../hosts/hosts-service.js'
import { LookupError } from '../shared/errors.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import type { Store } from '../storage/store.js'
import type { CliTasks } from './cli-tasks.js'
import type { TaskStore } from './task-store.js'
import { TeamRuns } from './team-runs.js'

/** Attach only managed local chat tasks already assigned by this lead. No implicit agent launches. */
export function teamService(
  store: Store,
  saved: TaskStore,
  tasks: CliTasks,
  lookup: CliLookup,
  hosts: HostsService,
  deps: Pick<OrcaDeps, 'agentLoad' | 'stopAgent'>,
  relay: ConstructorParameters<typeof TeamTurns>[0],
) {
  const turns = new TeamTurns(relay)
  const runs = new TeamRuns(
    store,
    async (hostId, id, session) => {
      const task = saved.get(id)
      if (!task || task.hostId !== hostId || task.sessionId !== session)
        throw new LookupError(404, 'Cannot find the team member.')
      if (task.chatClosed) return
      const result = await tasks.stop(id, {}, { hostId, local: true, everywhere: false })
      if (result.queued || result.outcome === 'unconfirmed')
        throw new LookupError(400, 'A member still has pending work.')
      // A halted record returns idle on retry even if the original queue is still suspended.
      const load = await deps.agentLoad(hosts.connection(hostId), session)
      if (result.outcome === 'idle' && load.working === true) {
        const conversationStop = hosts.capabilities(hostId).includes('agent-session.conversation-stop.v1')
        await deps.stopAgent(hosts.connection(hostId), session, 0, { conversationStop })
      }
      if (load.working !== false || load.queued !== 0 || load.asks !== 0 || load.background !== 0)
        throw new LookupError(400, 'Cannot confirm that the member chat is idle.')
    },
    Date.now,
    (id) => turns.detach(id),
  )
  const enabled = process.env.PITTER_AGENT_TEAM === '1'
  const request = async (caller: CliCaller, me: string | undefined, a: TeamAction) => {
    const host = caller.hostId
    if (!caller.local || caller.external || !host) throw new LookupError(403, 'Local team runs only.')
    if (!me && a.op === 'stop') return runs.stop(host, undefined, a.id)
    const self = me && (await lookup.sessions({ host, me }, caller)).self
    if (!self) throw new LookupError(403, 'An active local chat is required.')
    if (a.op === 'current') return { id: runs.current(host, self) ?? null }
    if (a.op === 'stop') return runs.stop(host, self, a.id)
    if (a.op === 'answer') return runs.answer(host, self, a.id, a.accept)
    if (a.op === 'start') {
      if (saved.all().some((t) => t.hostId === host && t.sessionId === self))
        throw new LookupError(403, 'Workers cannot start team runs.')
      const members = a.members.map((id) => {
        const t = saved.get(id)
        if (
          !t ||
          t.owner.hostId !== host ||
          t.owner.sessionId !== self ||
          t.hostId !== host ||
          !t.worktreeId ||
          t.external ||
          t.parent ||
          t.terminal ||
          t.state !== 'working' ||
          !t.round.sent
        )
          throw new LookupError(403, 'Choose active local chat tasks owned by this lead.')
        hosts.router?.check(host, t.sessionId, t.agent)
        return { id, session: t.sessionId, worktree: t.worktreeId, isolated: !!t.fresh }
      })
      const run = runs.start(host, self, members, a.limits)
      turns.watch(
        run.id,
        host,
        members.map((m) => m.session),
        run.limits.maxMemberTurns,
        () => {
          // The sweep retries any stop that has not yet been confirmed.
          void runs.stop(host, undefined, run.id).catch(() => {})
        },
      )
      return run
    }
    if (a.op === 'claim') {
      const task = saved.all().find((t) => t.hostId === host && t.sessionId === self && t.state === 'working')
      if (!task) throw new LookupError(403, 'Only active workers can claim tasks.')
      hosts.router?.check(host, self, task.agent)
    }
    return runs.apply(host, self, a)
  }
  let timer: ReturnType<typeof setInterval> | undefined
  return {
    ...(enabled ? { request } : {}),
    start() {
      if (!enabled && !runs.hasActive()) return
      const sweep = () => void runs.sweep(!enabled)
      // A previous process cannot account for turns during downtime.
      void runs.sweep(true)
      timer = setInterval(sweep, 3000)
      timer.unref()
    },
    async close() {
      clearInterval(timer)
      await runs.sweep(true)
    },
  }
}
