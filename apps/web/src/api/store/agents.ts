import type { DraftSnapshot } from '../../agent/draft-memory.js'
import { uiText } from '../../i18n/server-text.js'
import type { AgentTab } from '../store-types.js'
import { memberOf } from '@pitter/protocol'
import { newId } from './helpers.js'
import type { StoreContext } from './context.js'

export function agentsActions(ctx: StoreContext) {
  return {
    draftMemory: (id: string) => {
      return {
        current: ctx.chatDrafts.get(id),
        save(value: DraftSnapshot) {
          if (!ctx.agentTab(id)) return
          if (value.prompt.text || value.files.length || value.reply) ctx.chatDrafts.set(id, value)
          else ctx.chatDrafts.delete(id)
        },
      }
    },
    attachAgent: (hostId: string, sessionId: string, quote?: string) => {
      if (ctx.state.assistant?.hostId === hostId && ctx.state.assistant.sessionId === sessionId) {
        ctx.actions().openAssistant()
        return
      }
      const open = ctx.state.tabs.find((t) => t.kind === 'agent' && t.hostId === hostId && t.sessionId === sessionId)
      if (open) return ctx.actions().activate(open.id)
      const s = ctx.state.agents[hostId]?.find((x) => x.sessionId === sessionId)
      if (s?.terminalId) return ctx.actions().attachTerminal(hostId, s.terminalId, s.title)
      const m = memberOf(ctx.state.members, { hostId, sessionId })
      const tab: AgentTab = {
        id: newId('tab'),
        kind: 'agent',
        hostId,
        sessionId,
        agent: s?.agent ?? 'agent',
        // 팀원 세션이면 팀원 이름을 제목으로 쓴다.
        title: m?.name ?? s?.title ?? s?.agent ?? 'agent',
        ...(m ? { memberId: m.id } : {}),
        ...(s?.worktreeId ? { worktreeId: s.worktreeId } : {}),
      }
      if (quote) ctx.agentQuotes.set(tab.id, { tab, quote })
      ctx.openTab(tab)
    },
    workspaceSkills: async (hostId: string, worktreeId: string, agent: 'codex' | 'claude') => {
      if (ctx.state.disconnected) throw new Error(uiText('storeError.reconnecting'))
      const reqId = newId('req')
      const timer = setTimeout(() => ctx.pendingAgent.get(reqId)?.reject(new Error(uiText('storeError.skills'))), 12000)
      try {
        const result = ctx.request(reqId)
        ctx.client.send({ v: 1, type: 'agent.skills', hostId, worktreeId, agent, reqId })
        const page = await result
        if (
          page.type !== 'agent.skillsResult' ||
          page.hostId !== hostId ||
          page.worktreeId !== worktreeId ||
          page.agent !== agent
        )
          throw new Error(uiText('storeError.wrongSkills'))
        return page.catalog
      } finally {
        clearTimeout(timer)
        ctx.pendingAgent.delete(reqId)
      }
    },
    agentCommands: async (hostId: string, sessionId: string) => {
      if (ctx.state.disconnected) throw new Error(uiText('storeError.reconnecting'))
      const reqId = newId('req')
      const timer = setTimeout(
        () => ctx.pendingAgent.get(reqId)?.reject(new Error(uiText('storeError.commands'))),
        12000,
      )
      try {
        const result = ctx.request(reqId)
        ctx.client.send({ v: 1, type: 'agent.commands', hostId, sessionId, reqId })
        const page = await result
        if (page.type !== 'agent.commandsResult' || page.hostId !== hostId || page.sessionId !== sessionId)
          throw new Error(uiText('storeError.wrongCommands'))
        return page.catalog
      } finally {
        clearTimeout(timer)
        ctx.pendingAgent.delete(reqId)
      }
    },
    toolOutput: async (hostId: string, sessionId: string, itemId: string, revision: number) => {
      const reqId = newId('req')
      const timer = setTimeout(
        () => ctx.pendingAgent.get(reqId)?.reject(new Error(uiText('storeError.toolOutput'))),
        32000,
      )
      try {
        const result = ctx.request(reqId)
        ctx.client.send({ v: 1, type: 'agent.toolOutput', hostId, sessionId, itemId, revision, reqId })
        const page = await result
        if (
          page.type !== 'agent.toolResult' ||
          page.hostId !== hostId ||
          page.sessionId !== sessionId ||
          page.itemId !== itemId ||
          page.revision !== revision
        )
          throw new Error(uiText('storeError.toolChanged'))
        return page.output
      } finally {
        clearTimeout(timer)
        ctx.pendingAgent.delete(reqId)
      }
    },
    /**
     * 에이전트 칸을 세션 구독에 붙인다. 항목은 itemId마다 큰 revision만 남긴다.
     * 서버 WebSocket이 다시 열리거나 기기가 다시 붙으면, 구독이 끝나면(정상 끝 제외) 다시 붙는다.
     */
  }
}
