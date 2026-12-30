import { requireLocalWork } from '../agents/local-work.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { At } from '../callers/cli-caller.js'
import type { CliMessages } from '../callers/cli-messages.js'

/** How long to check that it stopped after sending the stop. In the conformance test it stopped within 0.1 seconds. */
export const HALT_MS = 10_000
/** How often to ask again whether it stopped or closed. */
const HALT_EVERY_MS = 1000

/** How one chat looks now. missing: not in a complete list. unknown: could not ask. */
export type Look = { status: 'working' | 'attention' | 'idle'; updatedAt: number } | 'missing' | 'unknown'
type Chat = { hostId: string; sessionId: string }

type Way = {
  hosts: Pick<HostsService, 'localProjects' | 'localSessions' | 'router'>
  messages: Pick<CliMessages, 'failed'>
}

/** Sends a stop to the current turn. ChatHalt.untilRest confirms that it stopped. */
export async function stopChat({ hosts, messages }: Way, to: At, sessionId: string): Promise<void> {
  await requireLocalWork(hosts, to.hostId)
    .stopAgent(sessionId)
    .catch((e: unknown) => {
      throw messages.failed(to, e, 'Could not send the stop')
    })
}

/** Closes the chat. The conversation history and worktree stay */
export async function closeChat({ hosts, messages }: Way, to: At, sessionId: string): Promise<void> {
  await requireLocalWork(hosts, to.hostId)
    .closeAgentSession(sessionId)
    .catch((e: unknown) => {
      throw messages.failed(to, e, 'Could not close the chat')
    })
}

/** Looks at the state of a chat and confirms that it stopped or closed. */
export class ChatHalt {
  constructor(
    private readonly opts: {
      hosts: Way['hosts'] & Pick<HostsService, 'summaries'>
      now?: () => number
      sleep?: (ms: number) => Promise<void>
    },
  ) {}

  async look({ hostId, sessionId }: Chat): Promise<Look> {
    const { hosts } = this.opts
    if (hosts.summaries().find((h) => h.id === hostId)?.state !== 'connected') return 'unknown'
    const local = requireLocalWork(hosts, hostId)

    const chat = local.sessions.list(hostId).find((s) => s.sessionId === sessionId)
    if (!chat) return 'missing'
    return chat.status === 'unknown' ? 'unknown' : { status: chat.status, updatedAt: chat.updatedAt }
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
    const { hosts } = this.opts
    const local = requireLocalWork(hosts, hostId)
    const gone = async () => (await local.agentPlaces(sessionId)) === 0 || undefined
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
    const { hosts } = this.opts
    const args = { requestId, timeoutMs: HALT_EVERY_MS }
    return requireLocalWork(hosts, chat.hostId).waitForAgent(args)
  }

  private async rests(chat: Chat, requestId: string | undefined): Promise<'yes' | 'queued' | undefined> {
    const { hosts } = this.opts
    const local = requireLocalWork(hosts, chat.hostId)
    const turn = requestId ? await this.waitForTurn(chat, requestId) : undefined
    if (turn?.status === 'done') return 'yes'
    const look = await this.look(chat)
    if (look === 'unknown') return undefined
    if (look === 'missing') {
      if ((await local.agentPlaces(chat.sessionId)) !== 0) return undefined
    } else if (look.status === 'attention' && !requestId) {
      // A Codex that was waiting stays in the list as attention even after it stops. It counts as stopped only when it reports neither a running turn nor anything to answer.
      const load = await local.agentLoad(chat.sessionId)
      if (load.working !== false || load.asks !== 0) return undefined
    } else if (look.status !== 'idle') return undefined
    return turn?.status === 'timed_out' && turn.stage === 'queued' ? 'queued' : 'yes'
  }
}
