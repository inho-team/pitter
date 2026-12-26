import { uiText } from '../../i18n/server-text.js'
import type { AgentSink, AgentSession } from '../store-types.js'
import { paneKey } from '../../terminal/pane-layout.js'
import {
  type AgentHistoryCursor,
  type AgentItem,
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
      let items = new Map<string, AgentItem>()
      let older: AgentHistoryCursor | undefined
      let loading: string | undefined
      let failed = false
      const removed = new Set<string>()
      const load = async () => {
        if (disposed || !older || loading || ctx.state.disconnected) return
        const cursor = older
        const reqId = newId('req')
        loading = reqId
        failed = false
        removed.clear()
        push()
        const timer = setTimeout(
          () => ctx.pendingAgent.get(reqId)?.reject(new Error(uiText('storeError.history'))),
          32000,
        )
        try {
          const result = ctx.request(reqId)
          ctx.client.send({ v: 1, type: 'agent.older', ...ref, reqId, cursor })
          const page = await result
          if (disposed || loading !== reqId) return
          if (page.type !== 'agent.olderPage' || page.hostId !== hostId || page.sessionId !== sessionId)
            throw new Error(uiText('storeError.wrongHistory'))
          // 읽는 사이에 도착한 실시간 수정과 삭제가 이전 페이지보다 우선한다.
          const merged = new Map<string, AgentItem>()
          for (const item of page.items) if (!removed.has(item.id)) merged.set(item.id, items.get(item.id) ?? item)
          for (const [id, item] of items) merged.set(id, item)
          items = merged
          older = page.older
        } catch {
          if (loading === reqId) failed = true
        } finally {
          clearTimeout(timer)
          ctx.pendingAgent.delete(reqId)
          if (!disposed && loading === reqId) {
            loading = undefined
            removed.clear()
            push()
          }
        }
      }
      const cancelHistory = () => {
        if (loading) ctx.pendingAgent.get(loading)?.reject(new Error(uiText('storeError.chatChanged')))
        loading = undefined
        older = undefined
        failed = false
        removed.clear()
      }
      let promptSuggestion: PromptSuggestion | null | undefined
      let startedAt: number | undefined
      let working = false
      let contextPercent: number | undefined
      let queue: AgentQueue | undefined
      let hostState = ctx.state.hosts.find((h) => h.id === hostId)?.state
      let disposed = false
      let retry = 0
      let retryTimer: ReturnType<typeof setTimeout> | undefined
      const push = () =>
        sink.update({
          items: [...items.values()],
          ...(older
            ? {
                history: {
                  state: loading ? ('loading' as const) : failed ? ('failed' as const) : ('ready' as const),
                  load: () => void load(),
                },
              }
            : {}),
          working,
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
      const offReconnect = ctx.client.onReconnect(attach)
      const applyItems = (m: Extract<ServerMessage, { type: 'agent.items' }>) => {
        for (const i of m.items) {
          const old = items.get(i.id)
          if (old && old.revision > i.revision) continue
          items.set(i.id, i)
        }
        for (const id of m.removed) {
          items.delete(id)
          if (loading) removed.add(id)
        }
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
          if (back) attach()
          return
        }
        if (!('sessionId' in m) || m.hostId !== hostId || m.sessionId !== sessionId) return
        if (m.type === 'agent.snapshot') {
          cancelHistory()
          older = m.older
          attaching = undefined
          clearTimeout(retryTimer)
          retry = 0
          items.clear()
          for (const i of m.items) items.set(i.id, i)
          working = m.working
          startedAt = m.startedAt
          promptSuggestion = m.promptSuggestion
          queue = m.queue
          push()
        } else if (m.type === 'agent.items') {
          applyItems(m)
        } else if (m.type === 'agent.ended') {
          cancelHistory()
          sink.ended(m.reason)
          clearTimeout(retryTimer)
          attaching = undefined
          if (m.reason !== 'end') retryAttach()
        }
      })
      const session: AgentSession = {
        setSuggestions(enabled) {
          if (disposed || enabled === suggestions) return
          suggestions = enabled
          promptSuggestion = undefined
          attach()
        },
        dispose: () => {
          if (disposed) return
          disposed = true
          cancelHistory()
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
