import {
  type AgentStatus,
  type CliEntry,
  type Member,
  type SessionBinding,
  type TeamsSnapshot,
  type Ticket,
  type TicketPatch,
  type Workflow,
  type WorkflowRun,
} from '@pitter/protocol'
import type { Followups } from '../workflow-followups.js'
import type { WorkflowsService } from '../workflows.js'

export type TicketEvent = {
  kind: 'created' | 'status' | 'assigned' | 'comment'
  comment?: import('@pitter/protocol').TicketComment
  silent?: boolean
  ticket: Ticket
  by?: string
}

export type AgentPort = {
  /**
   * Hands work to a member. open is a session this run already opened; without it, a new session is created in the ref worktree.
   * Does not send to the main conversation the user continues with. Returns the session it was sent to.
   */
  dispatch(
    member: Member,
    ref: { hostId: string; worktreeId: string } | null,
    text: string,
    open?: SessionBinding,
    requestId?: string,
  ): Promise<SessionBinding>
  /** Local work can finish before the first status update. Only its own receipt can complete the step. */
  result?(hostId: string, requestId: string, timeoutMs: number): Promise<string> | undefined
  read?(hostId: string, sessionId: string): Promise<CliEntry[]>
  worktree?(hostId: string, sessionId: string): string | undefined
  status(hostId: string, sessionId: string): AgentStatus | undefined
}

export type Allowance = 'ok' | 'full' | 'paused' | 'blocked'

/** Video rendering. Connects to the server's VideoService. */
export type VideoPort = {
  /** Creates a render job and returns its id. Throws if the path is wrong or something needed is missing. */
  start(q: { episode: string; final: boolean }): string
  /** Waits until the job ends or signal is aborted. */
  wait(id: string, signal: AbortSignal): Promise<{ status: 'done' | 'failed' | 'canceled' | 'aborted'; error?: string }>
  cancel(id: string): void
}

export type EngineOptions = {
  detached?: (lease: import('../../storage/team-worktrees.js').WorktreeLease, session: SessionBinding) => void
  store?: Pick<import('../../storage/store.js').Store, 'getSetting'>
  approvals?: Pick<import('../../shared/approvals.js').Approvals, 'wait'>
  workflows: WorkflowsService
  tickets: {
    comment?(id: string, body: string, authorName: string): unknown
    findKey?(key: string): Ticket | undefined
    find(id: string): Ticket | undefined
    patch(id: string, p: TicketPatch, by?: string, automatic?: boolean): unknown
  }
  teams: { snapshot(): TeamsSnapshot }
  agents: AgentPort
  evidence?: (ref: { hostId: string; worktreeId: string }, answer: string) => Promise<string>
  work?: (
    m: Member,
    ref: { hostId: string; worktreeId: string },
    text: string,
    signal: AbortSignal,
    update: (id: string, waiting: boolean) => void,
    requestId: string,
    queue?: (waiting: boolean) => void,
  ) => Promise<string>
  chat?: (m: Member, text: string, signal: AbortSignal) => Promise<string>
  /** Whether this engine on that device may be given new work. full means the limit was reached; paused means new work is on hold by choice. */
  allowance?: (hostId: string, engine: Member['engine']) => Allowance
  newId: () => string
  now: () => number
  fetch: typeof fetch
  /** Without it, action.video nodes fail. */
  video?: VideoPort
  log: (line: string) => void
}

export type Active =
  | {
      kind: 'agent'
      memberId: string
      hostId?: string
      sessionId?: string
      prMarker?: string
      reading?: boolean
      receipt?: boolean
      saw: boolean
      deadline: number
      waiting: boolean
      awaitingLease?: boolean
      sending?: boolean
      lease?: import('../../storage/team-worktrees.js').WorktreeLease
      resource?: string
      abort?: AbortController
      /** Not sent yet because the same member is doing another step. Called when its turn comes. */
      queued?: () => void
    }
  | { kind: 'wait'; timer: ReturnType<typeof setTimeout> }
  | { kind: 'human' }
  | { kind: 'async'; abort?: AbortController }
  | { kind: 'video'; jobId: string; timer: ReturnType<typeof setTimeout>; stop: AbortController }

export type Live = {
  autoTransition?: boolean
  run: WorkflowRun
  /** A copy of the graph at the start. This run uses it to the end even if the graph is edited meanwhile. */
  wf: Workflow
  visits: Map<string, number>
  active: Map<string, Active>
  pending: Set<string>
  followups?: Followups
  brief?: string
  lastMember?: string
  /** The session opened for each member in this run. Later steps are sent to it. */
  chats: Map<string, SessionBinding>
  done: boolean
  /** Suspended edge traversals, newest first to resume. */
  traversals: Generator<string>[]
}

export const MAX_VISITS_PER_NODE = 100
/** Maximum length of a chain in which ticket events from one workflow wake another. */
export const MAX_CHAIN = 2
export const BRANCHING = new Set(['human.check', 'human.ask', 'flow.condition', 'flow.loop'])

export class StepError extends Error {}
