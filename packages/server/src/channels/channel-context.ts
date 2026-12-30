import type { WorkflowEngine } from '../workflows/workflow-engine.js'
import type { WorkflowsService } from '../workflows/workflows.js'
import type { Team, SessionBinding } from '@pitter/protocol'
import { type ChannelRun, type Member } from '@pitter/protocol'
import type { OrcaDeps } from '../orca/orca-deps.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { SettingsStore } from '../hosts/settings-routes.js'
import type { SavedTask } from '../storage/records.js'
import type { BotHomes } from './bot-home.js'

export type Options = {
  outcomes?: import('./chat-outcomes.js').ChatOutcomes
  detached?: (lease: import('../storage/team-worktrees.js').WorktreeLease, session: SessionBinding) => void
  inventory?: import('./worktree-resolver.js').Inventory
  teams: () => Team[]
  runner: WorkflowEngine
  workflows: WorkflowsService
  store: SettingsStore & Partial<Pick<import('../storage/types.js').Store, 'saveChannels' | 'channelContext'>>
  members: () => Member[]
  hosts: Pick<HostsService, 'connection' | 'router'> & Partial<Pick<HostsService, 'localSessions' | 'localProjects'>>
  deps: Pick<OrcaDeps, 'createEmptyAgentSession' | 'sendToAgent' | 'waitForAgent' | 'readAgent' | 'stopAgent'>
  allowed: (hostId: string, engine: Member['engine']) => boolean
  /** Tool guide for the bot of a worktree session. */
  toolGuide?: (memberId: string) => string
  /** Bot folders and the tasks bots started. Without them, bots work directly in the linked worktree. */
  homes?: Pick<BotHomes, 'open' | 'reach'>
  turnContext?: (owner: string, session?: string) => string
  tasks?: () => SavedTask[]
  /** Whether the worker is waiting for a person. */
  asks?: (t: SavedTask) => boolean
}
/** The instructions around the user's text are in English, so say which language to answer in. */
export const ANSWER_LANGUAGE = "Write your answer in the language of the user's request."
export { VISUAL_GUIDE } from '../agents/local-provider.js'
export const active = (r: ChannelRun) => r.state === 'running' || r.state === 'waiting'
