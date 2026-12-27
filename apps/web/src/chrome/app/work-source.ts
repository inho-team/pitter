import { channelRoom, ticketKey, type ChannelSnapshot, type Ticket } from '@pitter/protocol'
import type { AppModel } from './model.js'

type Ref = { hostId: string; sessionId: string }
export function workThread(data: ChannelSnapshot, at: Ref) {
  const same = (s: Ref) => s.hostId === at.hostId && s.sessionId === at.sessionId
  const session = data.sessions.find(same)
  const run = data.runs.find((r) => r.workers?.some(same))
  const message = run && data.messages.find((m) => m.id === run.messageId)
  const source = message ?? session
  if (!source) return
  return data.messages.find((m) => m.roomId === source.roomId && m.id === source.threadId && m.threadId === m.id)
}

// Direct pickup and delegated threads can exist without a workflow run.
type OriginTicket = Pick<Ticket, 'id' | 'number'> & {
  session?: Ref
  thread?: { roomId: string; threadId: string }
}
export function workTicket(
  tickets: OriginTicket[],
  at: Ref,
  root: ReturnType<typeof workThread>,
  runTicketId?: string | null,
) {
  const workflow = tickets.find((k) => k.id === runTicketId)
  if (workflow) return workflow
  const direct = tickets.find((k) => k.session?.hostId === at.hostId && k.session.sessionId === at.sessionId)
  if (direct || !root) return direct
  return tickets.find((k) => k.thread?.roomId === root.roomId && k.thread.threadId === root.id)
}

export function workSource(model: AppModel, at: Ref) {
  const { store, rooms, members } = model
  const data = rooms.data
  const root = workThread(data, at)
  const room = root && channelRoom(data, root.roomId, members)
  const { agents, trees, runs, tickets } = store.get()
  const same = (s: Ref) => s.hostId === at.hostId && s.sessionId === at.sessionId
  const session = agents[at.hostId]?.find(same)
  const tree = session && trees[at.hostId]?.flatMap((r) => r.worktrees).find((w) => w.id === session.worktreeId)
  const run = runs.find((r) => r.ticketId && r.sessions?.some(same))
  const ticket = workTicket(tickets, at, root, run?.ticketId)
  const thread =
    room && root
      ? () => {
          model.openRoom(room.id)
          const { tabs, activeTabId } = store.get()
          const tab = tabs.find((t) => t.id === activeTabId && t.kind === 'room' && t.roomId === room.id)
          if (tab) store.showThread(tab.id, root.id)
        }
      : undefined
  const label = [
    room && (room.id.startsWith('dm:') ? '@' : '#') + room.name,
    ticket && ticketKey(ticket),
    tree?.displayName || tree?.branch,
  ]
    .filter(Boolean)
    .join(' · ')
  if (!label) return
  return { label, thread, open: thread ?? (ticket ? () => model.setTicketAt({ id: ticket.id }) : undefined) }
}
