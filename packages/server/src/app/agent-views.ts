import { sharedSettings } from '../storage/assistant-rules.js'
import { LocalViews } from '../agents/local-views.js'
import type { ReadImage } from '../agents/visual-routes.js'
import { AgentRelay } from '../agents/agent-relay.js'
import { TicketTaskStore } from '../tasks/task-store.js'
import { AskWatcher } from '../agents/asks.js'
import { WorkFloor } from '../agents/work-floor.js'
import type { AgentStatusWatcher } from '../agents/agent-status.js'
import type { Store } from '../storage/store.js'
import type { TeamsService } from '../teams/teams.js'

type ViewOptions = {
  sessions: import('../agents/local-session.js').LocalSessions
  store: Store
  teams: TeamsService
  watcher: AgentStatusWatcher
  checkUsage?(host: string, session: string): void
  log(line: string): void
}

export function createAgentViews({ sessions, store, teams, watcher, log, checkUsage }: ViewOptions) {
  const local = new LocalViews(
    sessions,
    checkUsage ? { enabled: () => sharedSettings(store).nativeChatPromptSuggestions, checkUsage } : undefined,
  )
  const agents = new AgentRelay({
    local,
    assistant: (hostId, sessionId) => teams.assistant.owns(hostId, sessionId),
  })
  const asks = new AskWatcher({ watcher, relay: agents, log })
  const saved = new TicketTaskStore(store)
  const work = new WorkFloor({
    watcher,
    relay: agents,
    task: (hostId, sessionId) => saved.all().findLast((x) => x.hostId === hostId && x.sessionId === sessionId)?.title,
    log,
  })
  const chatImage: ReadImage = async (hostId, sessionId, itemId, index) =>
    local.attached(hostId, sessionId) ? local.sessions.image(hostId, sessionId, itemId, index) : { ok: false }
  return { agents, asks, saved, work, chatImage }
}
