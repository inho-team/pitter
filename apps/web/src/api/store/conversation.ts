import { uiText } from '../../i18n/server-text.js'
import type { Pane, WorktreeRef } from '../store-types.js'
import {
  isRetiredAgent,
  type Member,
  type TerminalConversation,
  type TerminalBinding,
  type AgentItem,
  type ServerMessage,
} from '@pitter/protocol'
import { paneKey } from '../../terminal/pane-layout.js'
import { newId } from './helpers.js'
import type { StoreContext } from './context.js'

export function conversationActions(ctx: StoreContext) {
  const agentTerminalState = (tabId: string): 'hidden' | 'disabled' | 'ready' => {
    const tab = ctx.agentTab(tabId)
    if (!tab || tab.assistant || isRetiredAgent(tab.agent)) return 'hidden'
    const host = ctx.state.hosts.find((h) => h.id === tab.hostId)
    if (!host?.localChat) return tab.sessionId ? 'ready' : 'disabled'
    if (!['claude', 'codex'].includes(tab.agent)) return 'hidden'
    if (!tab.sessionId || ctx.state.disconnected || host.state !== 'connected') return 'disabled'
    const key = paneKey({ hostId: tab.hostId, terminalId: tab.sessionId })
    return ctx.agentSessions.get(key)?.idle?.() ? 'ready' : 'disabled'
  }
  return {
    agentTerminalState,
    launchTerminalAgent: async (
      ref: WorktreeRef,
      agent: Member['engine'],
      text: string,
      model?: string,
      effort?: string,
    ) => {
      if (isRetiredAgent(agent)) throw new Error(uiText('agent.retired'))
      if (ctx.state.disconnected) throw new Error(uiText('storeError.serverLost'))
      const reqId = newId('req')
      const result = ctx.request(reqId)
      const timer = setTimeout(
        () => ctx.pendingAgent.get(reqId)?.reject(new Error(uiText('storeError.create'))),
        125000,
      )
      try {
        ctx.client.send({
          v: 1,
          type: 'agent.launchTerminal',
          reqId,
          ...ref,
          agent,
          text,
          ...(model ? { model } : {}),
          ...(effort ? { effort } : {}),
        })
        const m = await result
        if (m.type !== 'agent.terminalLaunched' || m.hostId !== ref.hostId)
          throw new Error(uiText('storeError.wrongTerminal'))
        if (m.warning) ctx.notify(m.warning)
        return m
      } finally {
        clearTimeout(timer)
        ctx.pendingAgent.delete(reqId)
        void ctx.refreshTree(ref.hostId)
      }
    },
    /** 같은 대화를 CLI로 이어 가는 터미널 탭을 연다. */
    openAgentTerminal: (tabId: string, fork = false) => {
      const tab = ctx.agentTab(tabId)
      if (!tab?.sessionId || agentTerminalState(tabId) !== 'ready') return
      const reqId = newId('req')
      const opened = ctx.request(reqId)
      ctx.client.send({
        v: 1,
        type: fork ? 'agent.forkTerminal' : 'agent.terminal',
        reqId,
        hostId: tab.hostId,
        sessionId: tab.sessionId,
      })
      return opened
        .then((m) => {
          if (m.type !== 'agent.terminalOpened') return
          ctx.actions().attachTerminal(m.hostId, m.terminalId, tab.agent)
          void ctx.refreshTree(m.hostId)
        })
        .catch(ctx.notify)
    },
    watchTerminalChat: (
      { hostId, terminalId }: Pick<Pane, 'hostId' | 'terminalId'>,
      binding: TerminalBinding,
      source: string,
      receive: (page: TerminalConversation | null, replace: boolean) => void,
    ) => {
      const ref = { hostId, terminalId }
      let watchId = newId('watch')
      let previous: AgentItem[] = []
      const listen = (m: ServerMessage) => {
        if (
          m.type === 'terminal.liveChat' &&
          m.hostId === hostId &&
          m.terminalId === terminalId &&
          m.watchId === watchId
        ) {
          let page = m.conversation
          if (m.reuse) {
            const { from, count, firstId } = m.reuse
            if (!page || m.replace || previous[from]?.id !== firstId || from + count > previous.length)
              return receive(null, false)
            page = { ...page, items: previous.slice(from, from + count).concat(page.items ?? []) }
          }
          previous = page?.items ?? []
          receive(page, m.replace)
        }
      }
      ctx.terminalListeners.add(listen)
      const start = () => ctx.client.send({ v: 1, type: 'terminal.watchChat', ...ref, watchId, binding, source })
      const reconnect = ctx.client.onReconnect(() => {
        previous = []
        watchId = newId('watch')
        start()
      })
      start()
      return () => {
        reconnect()
        ctx.terminalListeners.delete(listen)
        if (!ctx.state.disconnected) ctx.client.send({ v: 1, type: 'terminal.unwatchChat', ...ref, watchId })
      }
    },
    terminalChat: async (
      { hostId, terminalId }: Pick<Pane, 'hostId' | 'terminalId'>,
      action: import('@pitter/protocol').TerminalChatAction,
    ) => {
      if (ctx.state.disconnected) throw new Error(uiText('storeError.serverLost'))
      const reqId = newId('req')
      const result = ctx.request(reqId)
      const timer = setTimeout(
        () => ctx.pendingAgent.get(reqId)?.reject(new Error(uiText('storeError.result'))),
        action.kind === 'send' && action.files?.length ? 300000 : 60000,
      )
      try {
        ctx.client.send({ v: 1, type: 'terminal.chat', reqId, hostId, terminalId, action })
        const m = await result
        if (m.type !== 'terminal.conversation' || m.hostId !== hostId || m.terminalId !== terminalId)
          throw new Error(uiText('storeError.wrongTerminal'))
        return m.conversation
      } finally {
        clearTimeout(timer)
        ctx.pendingAgent.delete(reqId)
      }
    },
  }
}
