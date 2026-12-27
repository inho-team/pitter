import { textBudget } from '@pitter/protocol'
import type { WorktreeRef, AgentTab } from '../store-types.js'
import type { StoreContext } from './context.js'
import { newId } from './helpers.js'

type Choice = { agent: string; model: string }

export function comparisonActions(ctx: StoreContext) {
  function available({ hostId, worktreeId }: WorktreeRef, agent: string) {
    const s = ctx.state
    return (
      !s.disconnected &&
      s.hosts.some((h) => h.id === hostId && h.state === 'connected') &&
      s.agentsAvailable[hostId]?.includes(agent) &&
      s.trees[hostId]?.some((r) => r.worktrees.some((w) => w.id === worktreeId))
    )
  }
  return {
    comparisonModels: async (ref: WorktreeRef, agent: string) => {
      if (!available(ref, agent)) return []
      const options = await ctx.readOptions({ ...ref, agent })
      return options.permissionModes.includes('ask') ? options.models.filter((m) => m.id.trim()) : []
    },
    compareModels: (ref: WorktreeRef, picks: Choice[], text: string) => {
      if (!text.trim() || textBudget(text).over || picks.length < 2 || picks.length > 3) return false
      if (new Set(picks.map((p) => JSON.stringify([p.agent, p.model]))).size !== picks.length) return false
      if (picks.some((p) => !p.model.trim() || !available(ref, p.agent))) return false
      const tabs: AgentTab[] = picks.map(({ agent, model }) => ({
        id: newId('tab'),
        kind: 'agent',
        hostId: ref.hostId,
        worktreeId: ref.worktreeId,
        agent,
        model,
        title: agent + ' · ' + model,
        permissionMode: 'ask',
        comparison: text,
      }))
      for (const tab of tabs) ctx.openTab(tab)
      for (const tab of tabs.slice(1)) ctx.actions().splitTab(tab.id, 'right')
      for (const tab of tabs) ctx.actions().sendAgent(tab.id, text, [], true, true)
      return true
    },
    retryComparison: (id: string) => {
      const tab = ctx.agentTab(id)
      if (
        !tab?.comparison ||
        tab.pendingText !== undefined ||
        tab.sessionId ||
        !tab.worktreeId ||
        tab.permissionMode !== 'ask'
      )
        return false
      if (!available({ hostId: tab.hostId, worktreeId: tab.worktreeId }, tab.agent)) return false
      return ctx.actions().sendAgent(id, tab.comparison, [], true, true)
    },
  }
}
