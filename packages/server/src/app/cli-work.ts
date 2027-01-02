import { requireLocalWork } from '../agents/local-work.js'
import { randomUUID } from 'node:crypto'
import { Kibitzer } from '../kibitzer/service.js'
export { kibitzerEnabled } from '../kibitzer/service.js'
import { chat } from '../channels/channel-chat.js'
import { channelRoom, memberOf } from '@pitter/protocol'
import type { AgentStatusWatcher } from '../agents/agent-status.js'
import type { CliLookup } from '../callers/cli-lookup.js'
import type { BotOf } from '../channels/bot-tools.js'
import type { ChannelService } from '../channels/channels.js'
import type { RoomOf } from '../cli/cli-tickets.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { Store } from '../storage/store.js'
import type { TaskStore } from '../tasks/task-store.js'
import type { TeamsService } from '../teams/teams.js'
import { CliMessages } from '../callers/cli-messages.js'
import { CliSessions } from '../tasks/cli-sessions.js'
import { ChatHalt } from '../tasks/chat-halt.js'
import { CliTasks } from '../tasks/cli-tasks.js'
import { TaskWatch } from '../tasks/task-watch.js'

type WorkOptions = {
  terminals?: import('../cli/cli-terminals.js').CliTerminals
  hosts: HostsService
  lookup: CliLookup
  log: (line: string) => void
  teams: TeamsService
  watcher: AgentStatusWatcher
  saved: TaskStore
  channels: ChannelService
  store: Store
}

export function createCliWork({ terminals, hosts, lookup, log, teams, watcher, saved, channels, store }: WorkOptions) {
  const messages = new CliMessages(hosts, lookup, log, {
    teams,
    open: (hostId, sessionId) => !!watcher.find(hostId, sessionId),
  })
  const taskWatch = new TaskWatch({ tasks: saved, hosts, watcher, log })
  const tasks = new CliTasks(
    hosts,
    lookup,
    messages,
    saved,
    taskWatch,
    (owner, to, agent) => channels.worker(owner, to, agent),
    teams.profiles,
    terminals,
  )
  taskWatch.schedule = () => tasks.schedule()
  const halts = new ChatHalt({ hosts })
  const sessions = new CliSessions({
    hosts,
    lookup,
    messages,
    halts,
    store,
    tasks: saved,
    assistant: () => teams.assistant.session,
  })
  /** Asks about the session that called a command. A chat after /clear is looked up again by its first ID. */
  async function ofCaller<T>(
    caller: { hostId: string | undefined },
    me: string,
    find: (at: { hostId: string; sessionId: string }) => T | undefined,
  ) {
    const { hostId } = caller
    if (!hostId) return undefined
    const direct = find({ hostId, sessionId: me })
    if (direct) return direct
    const root = await hosts.agentRoot(hostId, me).catch(() => undefined)
    return root && root !== me ? find({ hostId, sessionId: root }) : undefined
  }
  const opened = (at: { hostId: string; sessionId: string }) =>
    channels.snapshot().sessions.filter((s) => s.hostId === at.hostId && s.sessionId === at.sessionId)
  // The bot of that session. Looked up in sessions opened by a channel and sessions tied to a member.
  const botOf: BotOf = (caller, me) =>
    ofCaller(caller, me, (at) => opened(at)[0]?.memberId ?? memberOf(teams.snapshot().members, at)?.id)
  const roomOf: RoomOf = async (caller, me) => {
    const sessions = await ofCaller(caller, me, (at) => {
      const found = opened(at)
      return found.length ? found : undefined
    })
    const [room, ...others] = new Set(sessions?.map((s) => s.roomId))
    if (!room || others.length) return undefined
    return channelRoom(channels.snapshot(), room, teams.snapshot().members)?.id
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
      await requireLocalWork(hosts, host).sendToAgent(args)
    },
  })
  return { messaging: { messages, sessions }, tasks, taskWatch, botOf, roomOf, kibitzer }
}
