import { localWork } from '../agents/local-work.js'
import type { AgentSummary } from '@pitter/protocol'
import type { OpenAgent } from '../orca/client.js'
import type { AgentStatusWatcher } from '../agents/agent-status.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import { settled } from '../shared/errors.js'
import type { At } from '../callers/cli-caller.js'
import type { CliMessages } from '../callers/cli-messages.js'

/** How long to check that it stopped after sending the stop. In the conformance test it stopped within 0.1 seconds. */
export const HALT_MS = 10_000
/** How often to ask again whether it stopped or closed. */
const HALT_EVERY_MS = 1000

/** How one chat looks now. missing: not in a complete list. unknown: could not ask. */
export type Look = { status: 'working' | 'attention' | 'idle'; updatedAt: number } | 'missing' | 'unknown'
export type Lists = Map<string, Promise<{ agents: OpenAgent[]; truncated: boolean } | undefined>>
type Chat = { hostId: string; sessionId: string }

type Way = {
  hosts: Pick<HostsService, 'connection' | 'capabilities'>
  deps: Pick<OrcaDeps, 'stopAgent' | 'closeAgentSession'>
  messages: Pick<CliMessages, 'failed'>
}

/** Sends a stop to the current turn. ChatHalt.untilRest confirms that it stopped. */
export async function stopChat({ hosts, deps, messages }: Way, to: At, sessionId: string): Promise<void> {
  const conversationStop = hosts.capabilities(to.hostId).includes('agent-session.conversation-stop.v1')
  // Not subscribed, so the fence and turn are unknown. orca does not check a fence it does not know.
  await (
    localWork(hosts, to.hostId)?.stopAgent(sessionId) ??
    deps.stopAgent(hosts.connection(to.hostId), sessionId, 0, { conversationStop })
  ).catch((e: unknown) => {
    throw messages.failed(to, settled('agentSession.cancel', e), 'Could not send the stop')
  })
}

/** Closes the chat. The conversation history and worktree stay. orca gives no error when closing a chat that is already closed. */
export async function closeChat({ hosts, deps, messages }: Way, to: At, sessionId: string): Promise<void> {
  await (
    localWork(hosts, to.hostId)?.closeAgentSession(sessionId) ??
    deps.closeAgentSession(hosts.connection(to.hostId), sessionId)
  ).catch((e: unknown) => {
    throw messages.failed(to, settled('agentSession.close', e), 'Could not close the chat')
  })
}

/** Looks at the state of a chat and confirms that it stopped or closed. */
export class ChatHalt {
  constructor(
    private readonly opts: {
      hosts: Pick<HostsService, 'summaries' | 'openAgents' | 'connection'>
      watcher: Pick<AgentStatusWatcher, 'find' | 'ready'>
      deps: Pick<OrcaDeps, 'agentPlaces' | 'waitForAgent' | 'agentLoad'>
      now?: () => number
      sleep?: (ms: number) => Promise<void>
      /** When the list could not be read. */
      note: (hostId: string, e: unknown) => void
    },
  ) {}

  /** lists: lists per device, shared within one look. */
  async look({ hostId, sessionId }: Chat, lists: Lists = new Map()): Promise<Look> {
    const { hosts, watcher } = this.opts
    if (hosts.summaries().find((h) => h.id === hostId)?.state !== 'connected') return 'unknown'
    const local = localWork(hosts, hostId)
    if (local) {
      const chat = local.sessions.list(hostId).find((s) => s.sessionId === sessionId)
      if (!chat) return 'missing'
      return chat.status === 'unknown' ? 'unknown' : { status: chat.status, updatedAt: chat.updatedAt }
    }
    const live: AgentSummary | undefined = watcher.find(hostId, sessionId)
    if (live && live.status !== 'unknown') return { status: live.status, updatedAt: live.updatedAt }
    if (!lists.has(hostId))
      lists.set(
        hostId,
        hosts.openAgents(hostId).catch((e: unknown) => {
          this.opts.note(hostId, e)
          return undefined
        }),
      )
    const list = await lists.get(hostId)
    const found = list?.agents.find((a) => a.sessionId === sessionId)
    if (found) return { status: found.status, updatedAt: found.updatedAt }
    return !list || list.truncated || !watcher.ready(hostId) ? 'unknown' : 'missing'
  }

  /**
   * Waits until it stops. queued: it stopped and the text of requestId stayed in the queue. undefined: not confirmed in time.
   * A stopped chat appears as resting, drops out of the list, or keeps its state while only the turn ends (conformance test).
   * requestId: the last text sent. Left empty when unknown, such as a chat the user continued.
   */
  async untilRest(chat: Chat, timeoutMs: number, requestId?: string): Promise<'yes' | 'queued' | undefined> {
    return await this.until(timeoutMs, () => this.rests(chat, requestId))
  }

  /** Waits until it is not open anywhere. */
  async untilClosed({ hostId, sessionId }: Chat, timeoutMs: number): Promise<boolean> {
    const { hosts, deps } = this.opts
    const local = localWork(hosts, hostId)
    const gone = async () =>
      (await (local?.agentPlaces(sessionId) ?? deps.agentPlaces(hosts.connection(hostId), sessionId))) === 0 ||
      undefined
    return (await this.until(timeoutMs, gone)) ?? false
  }

  /** Asks every second until there is a value. Always asks at least once. */
  async until<T>(timeoutMs: number, check: () => Promise<T | undefined>): Promise<T | undefined> {
    const now = this.opts.now ?? Date.now
    const sleep = this.opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
    const end = now() + timeoutMs
    for (;;) {
      const found = await check()
      if (found !== undefined || now() >= end) return found
      await sleep(HALT_EVERY_MS)
    }
  }

  private waitForTurn(chat: Chat, requestId: string) {
    const { hosts, deps } = this.opts
    const args = { requestId, timeoutMs: HALT_EVERY_MS }
    return localWork(hosts, chat.hostId)?.waitForAgent(args) ?? deps.waitForAgent(hosts.connection(chat.hostId), args)
  }

  private async rests(chat: Chat, requestId: string | undefined): Promise<'yes' | 'queued' | undefined> {
    const { hosts, deps } = this.opts
    const local = localWork(hosts, chat.hostId)
    const turn = requestId ? await this.waitForTurn(chat, requestId) : undefined
    if (turn?.status === 'done') return 'yes'
    const look = await this.look(chat)
    if (look === 'unknown') return undefined
    if (look === 'missing') {
      if (
        (await (local?.agentPlaces(chat.sessionId) ??
          deps.agentPlaces(hosts.connection(chat.hostId), chat.sessionId))) !== 0
      )
        return undefined
    } else if (look.status === 'attention' && !requestId) {
      // A Codex that was waiting stays in the list as attention even after it stops. It counts as stopped only when it reports neither a running turn nor anything to answer.
      const load = await (local?.agentLoad(chat.sessionId) ??
        deps.agentLoad(hosts.connection(chat.hostId), chat.sessionId))
      if (load.working !== false || load.asks !== 0) return undefined
    } else if (look.status !== 'idle') return undefined
    return turn?.status === 'timed_out' && turn.stage === 'queued' ? 'queued' : 'yes'
  }
}
