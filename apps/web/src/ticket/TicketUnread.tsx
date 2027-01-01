import { useSyncExternalStore } from 'react'
import type { Ticket } from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'

const change = 'pitter-ticket-read'
function subscribe(update: () => void) {
  window.addEventListener(change, update)
  window.addEventListener('storage', update)
  return () => {
    window.removeEventListener(change, update)
    window.removeEventListener('storage', update)
  }
}
function key(ticket: Ticket) {
  return 'pitter.ticket.read.' + ticket.id + '.' + ticket.createdAt
}
function seen(ticket: Ticket) {
  try {
    return Number(localStorage.getItem(key(ticket))) || 0
  } catch {
    return 0
  }
}

export function markRead(ticket: Ticket, through: number) {
  const last = ticket.othersLastEventId
  if (!last || through < last || seen(ticket) >= last) return
  try {
    localStorage.setItem(key(ticket), String(last))
    window.dispatchEvent(new Event(change))
  } catch {
    /* Storage may be disabled. */
  }
}

export function TicketUnread({ ticket }: { ticket: Ticket }) {
  const { t } = useI18n()
  const read = useSyncExternalStore(
    subscribe,
    () => seen(ticket),
    () => 0,
  )
  return (ticket.othersLastEventId ?? 0) > read ? (
    <span role="img" aria-label={t('ticketActivity.unread')} style={{ color: 'var(--accent)' }}>
      ●
    </span>
  ) : null
}
