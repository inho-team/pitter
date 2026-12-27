import {
  messagePlace,
  ticketKey,
  TICKET_STATUSES,
  type ChannelMessage,
  type ChannelSnapshot,
  type Member,
  type Ticket,
  type TicketInput,
  type TicketPatch,
} from '@pitter/protocol'
import { TicketRuns } from './TicketRuns.js'
import { TicketChanges } from './TicketChanges.js'
import { TicketLinks } from './TicketLinks.js'
import { useState } from 'react'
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
export function ScopeButton({ scope }: { scope: ReturnType<typeof useTicketScope> }) {
  const { t } = useI18n()
  if (!scope.roomId) return null
  return (
    <button className="ui-btn" onClick={scope.toggle}>
      {t(scope.here ? 'ticket.allRooms' : 'ticket.thisRoom')}
    </button>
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
  const style = {
    minWidth: 0,
    flex: 1,
    color: 'var(--text)',
    background: 'var(--bg)',
    border: '1px solid var(--line2)',
    borderRadius: 6,
    padding: 4,
  }
  return (
    <div style={{ display: 'flex', gap: 6, padding: '0 10px 8px' }}>
      <select
        style={style}
        disabled={!!pending}
        aria-label={key + t('ticket.statusLabel')}
        value={pending?.status ?? ticket.status}
        onChange={(e) => {
          const status = TICKET_STATUSES.find((x) => x === e.target.value)
          if (status) void save({ status })
        }}
      >
        {TICKET_STATUSES.map((s) => (
          <option key={s} value={s}>
            {t(`ticket.status.${s}`)}
          </option>
        ))}
      </select>
      <select
        style={style}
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
export function MessageTickets({
  msg,
  data,
  actions,
}: {
  msg: ChannelMessage
  data: ChannelSnapshot
  actions: MessageActions | undefined
}) {
  const { t, lang } = useI18n()
  const [busy, setBusy] = useState(false)
  const [expanded, setExpanded] = useState(false)
  if (!actions) return null
  const { store, tickets, open } = actions
  const anchor = '#' + messageAnchor(msg)
  const linked = actions.index.get(anchor) ?? []
  const quote = (max: number) => {
    const footer = '\n\n' + (msg.name || t('channel.me')) + ' · ' + new Date(msg.at).toLocaleString(lang)
    const available = max - footer.length
    return msg.text.length <= available ? msg.text + footer : msg.text.slice(0, available - 1) + '…' + footer
  }
  const create = () => {
    const place = messagePlace(data, msg)
    const ref = place ? { workspace: { hostId: place.hostId, worktreeId: place.worktreeId } } : {}
    open({
      seed: {
        ...context(msg.roomId, data),
        ...ref,
        title: msg.text.trim().split(/\r?\n/)[0]!.slice(0, 200),
        body: quote(8000),
        link: anchor,
      },
    })
  }
  async function link(id: string) {
    if (!id || busy) return
    setBusy(true)
    try {
      await store.commentTicket(id, quote(1999 - anchor.length) + '\n' + anchor)
    } catch {
      /* Store notifies. */
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <details onToggle={(e) => setExpanded(e.currentTarget.open)} style={{ fontSize: 12, color: 'var(--muted)' }}>
        <summary style={{ cursor: 'pointer' }}>{t('ticket.actions')}</summary>
        <button className="room-link" onClick={create}>
          {t('ticket.fromMessage')}
        </button>
        <select
          style={{ maxWidth: '100%' }}
          disabled={busy}
          value=""
          aria-label={t('ticket.connect')}
          onChange={(e) => void link(e.target.value)}
        >
          <option value="">{t('ticket.connect')}</option>
          {expanded &&
            tickets
              .filter((k) => !linked.includes(k))
              .map((k) => (
                <option key={k.id} value={k.id}>
                  {ticketKey(k)} · {k.title}
                </option>
              ))}
        </select>
      </details>
      {linked.map((k) => (
        <div key={k.id} style={{ minWidth: 0 }}>
          <button className="room-link" onClick={() => open({ id: k.id })}>
            {ticketKey(k)} · {k.title} · {t(`ticket.status.${k.status}`)} ·{' '}
            {store.get().members.find((m) => m.id === k.assigneeId)?.name ?? t('ticket.unassigned')}
          </button>
          <TicketLinks ticket={k} includeComments />
          <TicketRuns store={store} ticketId={k.id} afterSave={(go) => go()} />
          <TicketChanges ticket={k} store={store} />
        </div>
      ))}
    </>
  )
}
