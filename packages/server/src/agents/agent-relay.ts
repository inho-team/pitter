import { ExecutionLocked } from '../shared/http.js'
import { QuestionGone } from '@pitter/core-runtime/errors'
import type { ClientMessage } from '@pitter/protocol'
import type { Viewer } from '../terminals/terminal-relay.js'
import type { LocalViews } from './local-views.js'

type Reply = Extract<ClientMessage, { type: 'agent.approve' | 'agent.answer' }>

function decision(intent: string) {
  if (/^(allow|accept|approve|yes)(_|$)/i.test(intent)) return 'approved'
  if (/^(deny|reject|decline|no)(_|$)/i.test(intent)) return 'denied'
  return 'responded'
}

function checkReply(canExecute?: () => boolean, intent?: string) {
  if (decision(intent ?? '') !== 'denied' && canExecute && !canExecute()) throw new ExecutionLocked()
}

export type AgentRelayOptions = {
  local: LocalViews
  assistant?(hostId: string, sessionId: string): boolean
}

export class AgentRelay {
  readonly local: LocalViews
  onResponse?: (kind: ReturnType<typeof decision>, target: { hostId: string; sessionId: string }) => void

  constructor(private readonly opts: AgentRelayOptions) {
    this.local = opts.local
  }

  async attach(viewer: Viewer, hostId: string, sessionId: string) {
    this.local.attach(viewer, hostId, sessionId)
  }

  detach(viewer: Viewer, hostId: string, sessionId: string) {
    this.local.detach(viewer, hostId, sessionId)
  }

  detachAll(viewer: Viewer) {
    this.local.detachAll(viewer)
  }

  state(hostId: string, sessionId: string) {
    return this.local.sessions.state(hostId, sessionId)
  }

  /** A notification must still match a pending approval on a connected screen. */
  async respond(a: Reply, requirePending = false, canExecute?: () => boolean) {
    const { hostId, sessionId, itemId } = a
    if (
      (a.type === 'agent.approve' && this.opts.assistant?.(hostId, sessionId)) ||
      (requirePending && !this.local.attached(hostId, sessionId))
    )
      throw new QuestionGone()
    const item = this.local.sessions.snapshot(hostId, sessionId).items.find((i) => i.id === itemId)
    if (!item || item.revision !== a.revision) throw new QuestionGone()
    if (a.type === 'agent.answer') {
      if (item.ask?.state !== 'pending') throw new QuestionGone()
      checkReply(canExecute)
      this.local.sessions.answer(a)
      this.onResponse?.('responded', { hostId, sessionId })
      return
    }
    const option = item.approval?.options.find((o) => o.id === a.optionId)
    if (!option || item.approval?.state !== 'pending') throw new QuestionGone()
    checkReply(canExecute, option.intent)
    const { unlockToken: _unlock, ...reply } = a
    this.local.sessions.approve(reply)
    this.onResponse?.(decision(option.intent ?? ''), { hostId, sessionId })
  }
}
