import { localWork } from '../agents/local-work.js'
import { randomUUID } from 'node:crypto'
import { Kibitzer } from '../kibitzer/service.js'
export { kibitzerEnabled } from '../kibitzer/service.js'
import { chat } from '../channels/channel-chat.js'
import { memberOf } from '@pitter/protocol'
import type { AgentStatusWatcher } from '../agents/agent-status.js'
import type { CliLookup } from '../callers/cli-lookup.js'
import type { ChannelService } from '../channels/channels.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import type { Store } from '../storage/store.js'
import type { TaskStore } from '../tasks/task-store.js'
import type { TeamsService } from '../teams/teams.js'
import { CliMessages } from '../callers/cli-messages.js'
import { CliSessions } from '../tasks/cli-sessions.js'
import { ChatHalt } from '../tasks/chat-halt.js'
import { CliTasks } from '../tasks/cli-tasks.js'
import { TaskWatch } from '../tasks/task-watch.js'

type WorkOptions = {
  hosts: HostsService
  lookup: CliLookup
  deps: OrcaDeps
  log: (line: string) => void
  teams: TeamsService
  watcher: AgentStatusWatcher
  saved: TaskStore
  channels: ChannelService
  store: Store
}

export function createCliWork({ hosts, lookup, deps, log, teams, watcher, saved, channels, store }: WorkOptions) {
  const messages = new CliMessages(hosts, lookup, deps, log, {
    teams,
    open: (hostId, sessionId) => !!watcher.find(hostId, sessionId),
  })
  const taskWatch = new TaskWatch({ tasks: saved, hosts, watcher, deps, log })
  const tasks = new CliTasks(
    hosts,
    lookup,
    messages,
    deps,
    saved,
    taskWatch,
    (owner, to, agent) => channels.worker(owner, to, agent),
    teams.profiles,
  )
  taskWatch.schedule = () => tasks.schedule()
  const halts = new ChatHalt({
    hosts,
    watcher,
    deps,
    note: (id, e) =>
      log(`could not check the chat list: ${id.slice(0, 8)}: ${e instanceof Error ? e.constructor.name : typeof e}`),
  })
  const sessions = new CliSessions({
    hosts,
    lookup,
    messages,
    deps,
    halts,
    store,
    tasks: saved,
    assistant: () => teams.assistant.session,
  })
  // The bot of the session that called the tool command. Looked up in sessions opened by a channel and sessions tied to a member. A chat after /clear is looked up again by its first ID.
  const botOf = async (caller: { hostId: string | undefined }, me: string) => {
    const find = (sessionId: string) =>
      channels.snapshot().sessions.find((s) => s.hostId === caller.hostId && s.sessionId === sessionId)?.memberId ??
      memberOf(teams.snapshot().members, { hostId: caller.hostId, sessionId })?.id
    if (!caller.hostId) return undefined
    const direct = find(me)
    if (direct) return direct
    const root = await (
      localWork(hosts, caller.hostId)?.agentRoot(me) ?? deps.agentRoot(hosts.connection(caller.hostId), me)
    ).catch(() => undefined)
    return root && root !== me ? find(root) : undefined
  }
  const kibitzer = new Kibitzer({
    store,
    tasks: saved,
    watcher,
    chat,
    local: (host) => hosts.summaries().some((h) => h.id === host && h.isLocal && h.state === 'connected'),
    allowed: (host, engine) => {
      if (!hosts.router) return false
      hosts.router.pick(host, engine, undefined, true)
      return true
    },
    member: (task) => {
      const { hostId, sessionId } = task.owner
      if (!hostId || !sessionId) return memberOf(teams.snapshot().members, task)?.id
      if (teams.assistant.owns(hostId, sessionId)) return teams.assistant.bot.id
      return (
        channels.snapshot().sessions.find((s) => s.hostId === hostId && s.sessionId === sessionId)?.memberId ??
        memberOf(teams.snapshot().members, { hostId, sessionId })?.id ??
        memberOf(teams.snapshot().members, task)?.id
      )
    },
    send: async (host, id, text) => {
      const args = { id, text, requestId: randomUUID() }
      await (localWork(hosts, host)?.sendToAgent(args) ?? deps.sendToAgent(hosts.connection(host), args))
    },
  })
  return { messaging: { messages, sessions }, tasks, taskWatch, botOf, kibitzer }
}
