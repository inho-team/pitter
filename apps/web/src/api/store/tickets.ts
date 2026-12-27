import type { StoreContext } from './context.js'

export function ticketsActions(ctx: StoreContext) {
  const pending = new Set<string>()
  return {
    startTicket: (id: string): 'started' | 'no-assignee' | 'no-worktree' | 'busy' => {
      const t = ctx.state.tickets.find((x) => x.id === id)
      if (t?.session) {
        ctx.actions().attachAgent(t.session.hostId, t.session.sessionId)
        return 'started'
      }
      if (
        t?.dispatch === 'waiting' ||
        t?.dispatch === 'starting' ||
        ctx.state.runs.some((r) => r.ticketId === id && (r.status === 'running' || r.status === 'waiting'))
      )
        return 'busy'
      if (!t?.assigneeId || !ctx.state.members.some((m) => m.id === t.assigneeId)) return 'no-assignee'
      if (pending.has(id)) return 'busy'
      pending.add(id)
      void ctx.client.tickets
        .start(id)
        .then(({ tickets }) => {
          const session = tickets.find((x) => x.id === id)?.session
          if (session) ctx.actions().attachAgent(session.hostId, session.sessionId)
        })
        .catch((e) => ctx.notify(e))
        .finally(() => pending.delete(id))
      return 'started'
    },
  }
}
