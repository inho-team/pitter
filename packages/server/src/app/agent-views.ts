import { LocalViews } from '../agents/local-views.js'
import type { ReadImage } from '../agents/visual-routes.js'
import { AgentRelay } from '../agents/agent-relay.js'
import { TicketTaskStore } from '../tasks/task-store.js'
import { AskWatcher } from '../agents/asks.js'
import { WorkFloor } from '../agents/work-floor.js'
import type { AgentStatusWatcher } from '../agents/agent-status.js'
import type { HostsService } from '../hosts/hosts-service.js'
import { readSettings } from '../hosts/settings-routes.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import type { Store } from '../storage/store.js'
import type { TeamsService } from '../teams/teams.js'

type ViewOptions = {
  sessions?: import('../agents/local-session.js').LocalSessions | undefined
  store: Store
  teams: TeamsService
  deps: OrcaDeps
  hosts: HostsService
  watcher: AgentStatusWatcher
  log(line: string): void
  clientId: string
}

export function createAgentViews({ sessions, store, teams, deps, hosts, watcher, log, clientId }: ViewOptions) {
  const local = sessions && new LocalViews(sessions)
  const agents = new AgentRelay({
    ...(local ? { local } : {}),
    store,
    assistant: (hostId, sessionId) => teams.assistant.owns(hostId, sessionId),
    deps,
    connection: (id) => hosts.connection(id),
    capabilities: (id) => hosts.capabilities(id),
    clientId,
    log,
  })
  const suggestions = (enabled: boolean) => agents.setPromptSuggestions(enabled)
  suggestions(readSettings(store).nativeChatPromptSuggestions)
  const asks = new AskWatcher({ watcher, relay: agents, log })
  const saved = new TicketTaskStore(store)
  const work = new WorkFloor({
    watcher,
    relay: agents,
    task: (hostId, sessionId) => saved.all().findLast((x) => x.hostId === hostId && x.sessionId === sessionId)?.title,
    log,
  })
  const chatImage: ReadImage = async (hostId, sessionId, itemId, index) => {
    if (local)
      return local.attached(hostId, sessionId) ? local.sessions.image(hostId, sessionId, itemId, index) : { ok: false }
    const path = agents.imagePath(hostId, sessionId, itemId, index)
    const worktreeId = watcher.find(hostId, sessionId)?.worktreeId
    return path && worktreeId ? deps.readChatImage(hosts.connection(hostId), worktreeId, path) : { ok: false }
  }
  return { agents, suggestions, asks, saved, work, chatImage }
}
