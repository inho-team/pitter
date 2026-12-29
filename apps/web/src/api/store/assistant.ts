import { uiText } from '../../i18n/server-text.js'
import type { AgentTab, WorktreeRef } from '../store-types.js'
import { type PitterSettings } from '@pitter/protocol'
import { isRetiredAgent, mainSession, memberSession } from '@pitter/protocol'
import { assistantLook } from '../assistant-tab.js'
import { newId } from './helpers.js'
import type { StoreContext } from './context.js'

function memberLocation(ctx: StoreContext, memberId: string, explicit?: WorktreeRef) {
  const locations = new Map<string, WorktreeRef>()
  for (const team of ctx.state.teams) {
    const at = team.defaultSpace
    if (at && team.memberIds.includes(memberId)) locations.set(JSON.stringify([at.hostId, at.worktreeId]), at)
  }
  const ref = explicit ?? (locations.size === 1 ? [...locations.values()][0] : undefined)
  if (!ref || !ctx.state.hosts.some((host) => host.id === ref.hostId && host.state === 'connected')) return
  if (ctx.actions().hasWorktree(ref)) return ref
}

export function assistantActions(ctx: StoreContext) {
  const assistantTab = () => ctx.state.tabs.find((t): t is AgentTab => t.kind === 'agent' && !!t.assistant)
  const assistantHost = () => ctx.state.assistant?.hostId ?? ctx.state.hosts.find((h) => h.isLocal)?.id
  return {
    maintenance: async (id: string, action: import('@pitter/protocol').MaintenanceAction['action']) => {
      const reqId = newId('req')
      const done = ctx.request(reqId)
      ctx.client.send({ v: 1, type: 'maintenance.action', reqId, id, action })
      await done
    },
    openAssistant: (): boolean => {
      const existing = assistantTab()
      if (existing) {
        ctx.actions().activate(existing.id)
        return true
      }
      const hostId = assistantHost()
      if (!hostId || !ctx.state.hosts.some((h) => h.id === hostId && h.isLocal)) return false
      ctx.openTab({
        kind: 'agent',
        id: newId('tab'),
        hostId,
        ...assistantLook(ctx.state),
      })
      return true
    },
    draftAssistant: (text: string) => {
      const draft = text.trim()
      if (!draft || ctx.state.disconnected) return false
      // The host can disconnect while the transcript is awaiting review.
      const hostId = assistantTab()?.hostId ?? assistantHost()
      if (!ctx.state.hosts.some((h) => h.id === hostId && h.isLocal && h.state === 'connected')) return false
      if (!ctx.actions().openAssistant()) return false
      const tab = ctx.agentTab(ctx.state.activeTabId ?? '')
      if (!tab?.assistant || tab.pendingText !== undefined) return false
      const prior = ctx.agentQuotes.get(tab.id)?.quote
      ctx.agentQuotes.set(tab.id, { tab, quote: prior ? prior + '\n' + draft : draft })
      ctx.patchTab(tab.id, {})
      return true
    },
    launchAgent: async (
      ref: WorktreeRef,
      agent: string,
      preferences: Pick<PitterSettings, 'agentDefaultSurface' | 'nativeChatProviders'>,
    ): Promise<void> => {
      if (isRetiredAgent(agent)) throw new Error(uiText('agent.retired'))
      const chat = preferences.nativeChatProviders[agent] ?? preferences.agentDefaultSurface === 'chat'
      if (chat || ctx.state.hosts.some((h) => h.id === ref.hostId && h.localChat)) {
        ctx.actions().startAgent(ref, agent)
        return
      }
      const reqId = newId('req')
      const opened = ctx.request(reqId)
      ctx.client.send({
        v: 1,
        type: 'agent.startTerminal',
        reqId,
        hostId: ref.hostId,
        worktreeId: ref.worktreeId,
        agent,
      })
      const m = await opened
      if (m.type !== 'agent.terminalOpened') throw new Error(uiText('storeError.start'))
      ctx.actions().attachTerminal(m.hostId, m.terminalId, agent)
      if (m.warning) ctx.notify(new Error(m.warning))
      void ctx.refreshTree(m.hostId)
    },
    /** 고른 워크트리에 새 에이전트 탭을 연다. 세션은 첫 보내기 때 만든다. */
    startAgent: (ref: WorktreeRef, agent: string, quote?: string, review?: { model?: string | undefined }) => {
      if (isRetiredAgent(agent)) throw new Error(uiText('agent.retired'))
      const tab: AgentTab = {
        id: newId('tab'),
        kind: 'agent',
        hostId: ref.hostId,
        worktreeId: ref.worktreeId,
        agent,
        title: agent,
        ...(review ? { permissionMode: 'ask' as const, ...(review.model ? { model: review.model } : {}) } : {}),
      }
      if (quote) ctx.agentQuotes.set(tab.id, { tab, quote })
      ctx.openTab(tab)
      return tab.id
    },
    quoteAgentTab: (tab: AgentTab, quote: string) => {
      if (!ctx.state.tabs.includes(tab) || tab.assistant || tab.pendingText !== undefined || ctx.state.disconnected)
        return false
      ctx.agentQuotes.set(tab.id, { tab, quote })
      ctx.actions().activate(tab.id)
      return true
    },
    takeAgentQuote: (tab: AgentTab) => {
      if (ctx.state.activeTabId !== tab.id || !ctx.state.tabs.includes(tab)) return
      const entry = ctx.agentQuotes.get(tab.id)
      ctx.agentQuotes.delete(tab.id)
      return entry?.quote
    },
    /**
     * Reuse the live conversation. New drafts require a deliberate or unambiguous team location.
     * 세션은 첫 보내기 때 서버가 지시문을 붙여 만든다.
     */
    openMember: (memberId: string, workspace?: { hostId: string; worktreeId: string }): 'opened' | 'no-worktree' => {
      const m = ctx.state.members.find((x) => x.id === memberId)
      if (!m) return 'opened'
      const chat = memberSession(m, ctx.state.agents)
      const live = chat?.status === 'attention' ? chat : mainSession(m, ctx.state.agents)
      if (live && (!workspace || (live.hostId === workspace.hostId && live.worktreeId === workspace.worktreeId))) {
        ctx.actions().attachAgent(live.hostId, live.sessionId)
        return 'opened'
      }
      const ref = memberLocation(ctx, m.id, workspace)
      if (!ref) return 'no-worktree'
      const draft = ctx.state.tabs.find(
        (t) =>
          t.kind === 'agent' &&
          t.memberId === m.id &&
          !t.sessionId &&
          t.hostId === ref.hostId &&
          t.worktreeId === ref.worktreeId,
      )
      if (draft) {
        ctx.set({ activeTabId: draft.id })
        return 'opened'
      }
      ctx.openTab({
        id: newId('tab'),
        kind: 'agent',
        hostId: ref.hostId,
        worktreeId: ref.worktreeId,
        agent: m.engine,
        title: m.name,
        memberId: m.id,
        ...(m.model ? { model: m.model } : {}),
      })
      return 'opened'
    },
  }
}
