import type { EngineOptions } from './engine/types.js'

type Context = Pick<EngineOptions, 'tickets' | 'log'>
export function ticketProgress(
  o: Context,
  id: string | null,
  by: string,
  event: 'start' | 'done' | 'failed' | 'canceled',
) {
  if (!id) return
  const ticket = o.tickets.find(id)
  if (!ticket || ticket.status === 'done') return
  try {
    if (event === 'start' && ticket.status === 'todo') o.tickets.patch(id, { status: 'progress' }, by, true)
    if (event === 'done' && ticket.status === 'progress') o.tickets.patch(id, { status: 'review' }, by, true)
    // Raw agent errors can contain credentials or private task output.
    if (event === 'canceled') o.tickets.comment?.(id, 'Work was canceled.', 'Pitter')
    if (event === 'failed') o.tickets.comment?.(id, 'Work failed. Check the linked run for details.', 'Pitter')
  } catch {
    o.log('Could not update ticket for ' + by)
  }
}
