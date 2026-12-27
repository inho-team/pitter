import { ticketPrompt } from '@pitter/protocol'
import type { StoreContext } from './context.js'

export function ticketsActions(ctx: StoreContext) {
  return {
    startTicket: (id: string): 'started' | 'no-assignee' | 'no-worktree' | 'busy' => {
      const t = ctx.state.tickets.find((x) => x.id === id)
      if (t?.session) {
        ctx.actions().attachAgent(t.session.hostId, t.session.sessionId)
        return 'started'
      }
      if (
        t?.dispatch === 'starting' ||
        ctx.state.runs.some((r) => r.ticketId === id && (r.status === 'running' || r.status === 'waiting'))
      )
        return 'busy'
      if (!t?.assigneeId || !ctx.state.members.some((m) => m.id === t.assigneeId)) return 'no-assignee'
      if (ctx.actions().openMember(t.assigneeId, t.workspace ?? undefined) === 'no-worktree') return 'no-worktree'
      // 팀원 탭이 첫 메시지로 세션을 만드는 중이면 프롬프트가 버려지니 알린다.
      if (!ctx.state.activeTabId || !ctx.actions().sendAgent(ctx.state.activeTabId, ticketPrompt(t))) return 'busy'
      if (t.status !== 'progress')
        void ctx
          .actions()
          .patchTicket(id, { status: 'progress' })
          .catch(() => {})
      return 'started'
    },
    /** 돌고 있는 세션을 탭으로 연다(이미 열려 있으면 그 탭으로 간다). */
  }
}
