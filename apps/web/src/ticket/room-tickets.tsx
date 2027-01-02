import {
  ticketKey,
  ticketStatusChoices,
  TICKET_STATUSES,
  type ChannelMessage,
  type ChannelSnapshot,
  type Member,
  type Ticket,
  type TicketInput,
  type TicketPatch,
} from '@pitter/protocol'
import { useState } from 'react'
import './ticket-edits.css'
import type { PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'

export type Seed = Partial<TicketInput>
export function context(roomId: string | undefined, data: ChannelSnapshot): Seed {
  if (!roomId) return {}
  const ids = data.rooms.find((r) => r.id === roomId)?.teamIds
  return { roomId, source: 'channel', ...(ids?.length === 1 ? { teamId: ids[0] } : {}) }
}
export function useTicketScope(roomId: string | undefined, tickets: Ticket[]) {
  const [allFor, setAllFor] = useState<string>()
  const here = roomId && roomId !== allFor ? roomId : undefined
  return {
    roomId,
    here,
    tickets: here ? tickets.filter((k) => k.roomId === here) : tickets,
    toggle: () => setAllFor(here),
  }
}
/** Picks between this conversation's tickets and every ticket, and shows which one is on screen. */
export function ScopeSwitch({ scope }: { scope: ReturnType<typeof useTicketScope> }) {
  const { t } = useI18n()
  if (!scope.roomId) return null
  const choice = (here: boolean, label: string) => (
    <button
      type="button"
      aria-pressed={!!scope.here === here}
      onClick={() => {
        if (!!scope.here !== here) scope.toggle()
      }}
    >
      {label}
    </button>
  )
  return (
    <div role="group" aria-label={t('ticket.scope')} className="ui-seg">
      {choice(true, t('ticket.scopeHere'))}
      {choice(false, t('mobile.filterAll'))}
    </div>
  )
}
export function TicketEdits({
  store,
  ticket,
  members,
}: {
  store: Pick<PitterStore, 'patchTicket'>
  ticket: Ticket
  members: Member[]
}) {
  const { t } = useI18n()
  const [pending, setPending] = useState<TicketPatch>()
  async function save(change: TicketPatch) {
    setPending(change)
    try {
      await store.patchTicket(ticket.id, change)
    } catch {
      /* The store displays the error. */
    } finally {
      setPending(undefined)
    }
  }
  const key = ticketKey(ticket) + ' · '
  return (
    <div className="ticket-edits">
      <select
        disabled={!!pending}
        aria-label={key + t('ticket.statusLabel')}
        value={pending?.status ?? ticket.status}
        onChange={(e) => {
          const status = TICKET_STATUSES.find((x) => x === e.target.value)
          if (status) void save({ status })
        }}
      >
        {ticketStatusChoices(ticket).map((s) => (
          <option key={s} value={s}>
            {t(`ticket.status.${s}`)}
          </option>
        ))}
      </select>
      <select
        disabled={!!pending}
        aria-label={key + t('ticket.assignee')}
        value={(pending?.assigneeId === undefined ? ticket.assigneeId : pending.assigneeId) ?? ''}
        onChange={(e) => void save({ assigneeId: e.target.value || null })}
      >
        <option value="">{t('ticket.unassigned')}</option>
        {members.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
      </select>
    </div>
  )
}

export function ticketAnchors(ticket: Ticket) {
  return new Set(
    [
      ticket.link,
      ...(ticket.comments ?? []).map((c) => c.body.slice(c.body.lastIndexOf('\n') + 1)),
      ...(ticket.thread ? ['#message-' + encodeURIComponent(ticket.thread.threadId)] : []),
    ].filter((link) => link.startsWith('#message-')),
  )
}
export function messageIndex(tickets: Ticket[]) {
  const links = new Map<string, Ticket[]>()
  for (const ticket of tickets) {
    for (const ref of ticketAnchors(ticket)) {
      const list = links.get(ref) ?? []
      list.push(ticket)
      links.set(ref, list)
    }
  }
  return links
}
export type MessageActions = {
  index: Map<string, Ticket[]>
  store: PitterStore
  tickets: Ticket[]
  open(at: { id?: string; seed?: Seed }): void
}
export function messageAnchor(msg: ChannelMessage) {
  return 'message-' + encodeURIComponent(msg.id)
}
