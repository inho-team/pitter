import type { AgentTab } from '../store-types.js'
import { memberOf } from '@pitter/protocol'
import { newId } from './helpers.js'
import type { StoreContext } from './context.js'

export function agentsActions(ctx: StoreContext) {
  return {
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
      if (ctx.state.disconnected) throw new Error('서버에 다시 연결하고 있습니다.')
      const reqId = newId('req')
      const timer = setTimeout(
        () => ctx.pendingAgent.get(reqId)?.reject(new Error('스킬 목록을 불러오지 못했습니다.')),
        12000,
      )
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
          throw new Error('다른 워크트리나 에이전트의 스킬 목록입니다.')
        return page.catalog
      } finally {
        clearTimeout(timer)
        ctx.pendingAgent.delete(reqId)
      }
    },
    agentCommands: async (hostId: string, sessionId: string) => {
      if (ctx.state.disconnected) throw new Error('서버에 다시 연결하고 있습니다.')
      const reqId = newId('req')
      const timer = setTimeout(
        () => ctx.pendingAgent.get(reqId)?.reject(new Error('명령 목록을 불러오지 못했습니다.')),
        12000,
      )
      try {
        const result = ctx.request(reqId)
        ctx.client.send({ v: 1, type: 'agent.commands', hostId, sessionId, reqId })
        const page = await result
        if (page.type !== 'agent.commandsResult' || page.hostId !== hostId || page.sessionId !== sessionId)
          throw new Error('다른 세션의 명령 목록입니다.')
        return page.catalog
      } finally {
        clearTimeout(timer)
        ctx.pendingAgent.delete(reqId)
      }
    },
    toolOutput: async (hostId: string, sessionId: string, itemId: string, revision: number) => {
      const reqId = newId('req')
      const timer = setTimeout(
        () => ctx.pendingAgent.get(reqId)?.reject(new Error('도구 출력을 불러오지 못했습니다.')),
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
          throw new Error('도구 실행 기록이 바뀌었습니다.')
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
