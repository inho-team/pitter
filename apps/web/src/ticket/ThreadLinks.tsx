import { ticketKey, type WorkflowRun } from '@pitter/protocol'
import type { AppModel } from '../chrome/app/model.js'
import { TicketsIcon, WorkflowIcon } from '../theme/icons.js'
import { messageAnchor, ticketAnchors } from './room-tickets.js'

export function openMessage(model: AppModel, link: string) {
  const { rooms, store } = model
  const msg = rooms.data.messages.find((m) => '#' + messageAnchor(m) === link)
  if (!msg) return store.notify(new Error(model.t('ticket.sourceGone')))
  model.setTicketAt(undefined)
  model.openRoom(msg.roomId)
  const tab = store.get().activeTabId
  if (tab) store.showThread(tab, msg.threadId)
  requestAnimationFrame(() => document.getElementById(link.slice(1))?.scrollIntoView({ block: 'center' }))
}

export function RunThreads({ model, run, leave }: { model: AppModel; run: WorkflowRun; leave(go: () => void): void }) {
  const { tickets, rooms, members, t } = model
  const ticket = tickets.find((k) => k.id === run.ticketId)
  const refs = ticket && ticketAnchors(ticket)
  const origins = rooms.data.runs.filter((r) => r.flow?.runId === run.id).map((r) => r.messageId)
  const messages = rooms.data.messages.filter((m) => origins.includes(m.id) || refs?.has('#' + messageAnchor(m)))
  const sessions = run.sessions ?? []
  if (!messages.length && !sessions.length) return null
  return (
    <div style={{ display: 'flex', gap: 8, overflowX: 'auto', padding: '4px 16px', flexShrink: 0 }}>
      {messages.map((m) => (
        <button
          key={m.id}
          className="room-link"
          style={{ whiteSpace: 'nowrap' }}
          onClick={() => leave(() => openMessage(model, '#' + messageAnchor(m)))}
        >
          {t('room.thread')} · {m.text.slice(0, 36)}
        </button>
      ))}
      {sessions.map((s) => (
        <button
          key={JSON.stringify([s.hostId, s.sessionId, s.nodeId])}
          className="room-link"
          style={{ whiteSpace: 'nowrap' }}
          onClick={() => leave(() => model.roomProps.openSession(s))}
        >
          {t('dag.open')} · {members.find((m) => m.id === s.memberId)?.name ?? s.nodeId}
        </button>
      ))}
    </div>
  )
}

export function SessionLinks({ model }: { model: AppModel }) {
  const { active, feed, runs, tickets, workflows, store } = model
  if (feed || active?.kind !== 'agent' || !active.sessionId) return null
  const same = (s: { hostId: string; sessionId: string }) =>
    s.hostId === active.hostId && s.sessionId === active.sessionId
  const linked = runs.filter((r) => r.sessions?.some(same) && workflows.some((w) => w.id === r.workflowId))
  const { sessions, runs: channelRuns } = model.rooms.data
  const chat = sessions.find(same)
  const ticketIds = new Set(linked.map((r) => r.ticketId))
  for (const r of channelRuns) if (r.ticketId && r.workers?.some(same)) ticketIds.add(r.ticketId)
  const related = tickets.filter(
    (k) =>
      (k.session && same(k.session)) ||
      ticketIds.has(k.id) ||
      (chat && k.thread?.roomId === chat.roomId && k.thread.threadId === chat.threadId),
  )
  if (!linked.length && !related.length) return null
  return (
    <div style={{ display: 'flex', flex: 'none', gap: 6, overflowX: 'auto', maxWidth: 260, whiteSpace: 'nowrap' }}>
      {related.map((k) => (
        <button
          key={k.id}

          title={`${ticketKey(k)} · ${k.title}`}
          onClick={() => model.setTicketAt({ id: k.id })}
        >
          <TicketsIcon size={14} />
          {ticketKey(k)}
        </button>
      ))}
      {linked.map((r) => (
        <button
          key={r.id}

          title={`${workflows.find((w) => w.id === r.workflowId)?.name} #${r.number}`}
          onClick={() => store.selectProcess(r.workflowId, r.id)}
        >
          <WorkflowIcon size={14} />#{r.number}
        </button>
      ))}
    </div>
  )
}
