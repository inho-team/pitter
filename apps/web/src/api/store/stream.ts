import { agentHistory } from './history.js'
import type { AgentSink, AgentSession } from '../store-types.js'
import { paneKey } from '../../terminal/pane-layout.js'
import {
  turnControl,
  type TurnControl,
  type PromptSuggestion,
  type AgentQueue,
  type ServerMessage,
} from '@pitter/protocol'
import { newId, REATTACH_DELAYS } from './helpers.js'
import type { StoreContext } from './context.js'

export function streamActions(ctx: StoreContext) {
  return {
    connectAgent: (hostId: string, sessionId: string, sink: AgentSink, suggestions = false): AgentSession => {
      const key = paneKey({ hostId, terminalId: sessionId })
      const ref = { hostId, sessionId }
      const history = agentHistory(ctx, ref, () => push())
      let promptSuggestion: PromptSuggestion | null | undefined
      let startedAt: number | undefined
      let working = false
      let control: TurnControl = {}
      let forced = false
      let contextPercent: number | undefined
      let queue: AgentQueue | undefined
      let hostState = ctx.state.hosts.find((h) => h.id === hostId)?.state
      let disposed = false
      let retry = 0
      let retryTimer: ReturnType<typeof setTimeout> | undefined
      const push = () =>
        sink.update({
          ...history.view(),
          working,
          ...control,
          ...(forced ? { forced } : {}),
          ...(promptSuggestion && suggestions && !working && !queue?.messages.length ? { promptSuggestion } : {}),
          ...(working && startedAt ? { startedAt } : {}),
          ...(contextPercent !== undefined ? { contextPercent } : {}),
          ...(queue ? { queue } : {}),
        })
      let attaching: string | undefined
      const retryAttach = () => {
        clearTimeout(retryTimer)
        if (!disposed && !ctx.state.disconnected && (hostState === undefined || hostState === 'connected'))
          retryTimer = setTimeout(attach, REATTACH_DELAYS[Math.min(retry++, REATTACH_DELAYS.length - 1)])
      }
      const attach = () => {
        if (disposed || ctx.state.disconnected || (hostState && hostState !== 'connected')) return
        attaching = newId('req')
        clearTimeout(retryTimer)
        retryTimer = undefined
        ctx.client.send({
          v: 1,
          type: 'agent.attach',
          reqId: attaching,
          ...ref,
          ...(suggestions ? { promptSuggestions: true } : {}),
        })
      }
      const offReconnect = ctx.client.onReconnect(() => {
        if (!forced) attach()
      })
      const applyItems = (m: Extract<ServerMessage, { type: 'agent.items' }>) => {
        history.apply(m)
        control = turnControl(control, m)
        if (m.working !== undefined) working = m.working
        if (!working) startedAt = undefined
        else if (m.startedAt) startedAt = m.startedAt
        if (m.promptSuggestion !== undefined) promptSuggestion = m.promptSuggestion
        if (working) promptSuggestion = null
        if (m.contextPercent !== undefined) contextPercent = m.contextPercent
        if (m.queue) queue = m.queue
        push()
      }
      const off = ctx.actions().onTerminalMessage((m) => {
        if (m.type === 'error' && attaching && m.reqId === attaching) {
          attaching = undefined
          sink.ended('error')
          retryAttach()
          return
        }
        if (m.type === 'hosts.changed') {
          const now = m.hosts.find((h) => h.id === hostId)?.state
          const back = now === 'connected' && hostState !== 'connected' && !attaching
          if (now !== 'connected') attaching = undefined
          hostState = now
          if (back && !forced) attach()
          return
        }
        if (!sameSession(m, hostId, sessionId)) return
        if (m.type === 'agent.snapshot') {
          history.reset(m)
          attaching = undefined
          clearTimeout(retryTimer)
          retry = 0
          forced = false
          control = turnControl(control, m)
          working = m.working
          startedAt = m.startedAt
          promptSuggestion = m.promptSuggestion
          queue = m.queue
          push()
        } else if (m.type === 'agent.items') {
          applyItems(m)
        } else if (m.type === 'agent.ended') {
          history.reset()
          control = {}
          working = false
          queue = undefined
          forced = m.reason === 'forced'
          push()
          clearTimeout(retryTimer)
          attaching = undefined
          if (forced) return
          sink.ended(m.reason)
          if (m.reason !== 'end') retryAttach()
        }
      })
      const session: AgentSession = {
        resume: () => forced && attach(),
        setSuggestions(enabled) {
          if (disposed || enabled === suggestions) return
          suggestions = enabled
          promptSuggestion = undefined
          if (!forced) attach()
        },
        dispose: () => {
          if (disposed) return
          disposed = true
          history.reset()
          clearTimeout(retryTimer)
          off()
          offReconnect()
          if (ctx.agentSessions.get(key) === session) ctx.agentSessions.delete(key)
          ctx.client.send({ v: 1, type: 'agent.detach', ...ref })
        },
      }
      ctx.agentSessions.get(key)?.dispose()
      ctx.agentSessions.set(key, session)
      attach()
      return session
    },
    /**
     * 보낸다. 세션이 아직 없으면 첫 메시지로 만든다. 보냈으면 true, 세션을 만드는 중이거나 탭을 모르면 false.
     * 파일이 있으면 기기에 다 올라간 뒤에 답하고, 실패하면 알리고 false를 준다.
     */
  }
}

function sameSession(m: ServerMessage, hostId: string, sessionId: string) {
  return 'sessionId' in m && m.hostId === hostId && m.sessionId === sessionId
}
