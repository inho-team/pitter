import { TicketUnread } from '../ticket/TicketUnread.js'
import {
  sortTickets,
  ticketKey,
  type AgentSummary,
  type BrowserSpaceView,
  type Member,
  type Ticket,
} from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'
import { GlobeIcon } from '../theme/icons.js'
import { spacesOf } from './TicketSpaces.js'
import { BotState, LIST_ORDER, TagPill, assigneeOf } from './tags.js'

import { TicketEdits } from './room-tickets.js'
import { TaskBoard } from './TaskBoard.js'
type Props = {
  store?: import('../api/store.js').PitterStore
  tickets: Ticket[]
  members: Member[]
  agents: Record<string, AgentSummary[]>
  /** Agent browser spaces. Marks tickets that have one. */
  spaces?: BrowserSpaceView[]
  onNew?(): void
  onOpen(id: string): void
}

/** The Tickets tab in the right panel (mockup section 4.0.5): groups by status → ticket rows (two-line title, key, tags, assignee). */
export function TicketsPanel({ store, tickets, members, agents, spaces = [], onNew, onOpen }: Props) {
  const { t } = useI18n()
  const board = store && <TaskBoard store={store} tickets={tickets} onOpen={onOpen} />
  if (tickets.length === 0)
    return (
      <div style={{ padding: '8px 12px 24px' }}>
        {board}
        <div style={{ padding: 24, textAlign: 'center', fontSize: 13, color: 'var(--muted)' }}>
          <p style={{ margin: '0 0 12px' }}>{t('ticket.empty')}</p>
          {onNew && (
            <button className="ui-btn" onClick={onNew}>
              {t('ticket.create')}
            </button>
          )}
        </div>
      </div>
    )
  return (
    <div style={{ padding: '8px 12px 24px' }}>
      {board}
      {LIST_ORDER.map((status) => {
        const list = sortTickets(tickets.filter((x) => x.status === status))
        if (list.length === 0) return null
        return (
          <section key={status}>
            <h3 style={{ margin: 0, padding: '16px 10px 8px', fontSize: 12, fontWeight: 600, color: 'var(--muted)' }}>
              {t(`ticket.status.${status}`)} <span style={{ fontWeight: 400 }}>{list.length}</span>
            </h3>
            {list.map((k) => {
              const m = assigneeOf(k, members)
              return (
                <div key={k.id}>
                  <button
                    className="row"
                    data-ticket={k.id}
                    onClick={() => onOpen(k.id)}
                    style={{
                      width: '100%',
                      padding: '10px 10px 4px',
                      borderRadius: 8,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                      textAlign: 'left',
                    }}
                  >
                    <span
                      style={{
                        fontSize: 13,
                        lineHeight: 1.5,
                        color: 'var(--text)',
                        display: '-webkit-box',
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: 'vertical',
                        overflow: 'hidden',
                      }}
                    >
                      {k.title}
                    </span>
                    <span
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        fontSize: 12,
                        color: 'var(--muted)',
                        width: '100%',
                      }}
                    >
                      <span className="mono">{ticketKey(k)}</span>
                      <TicketUnread ticket={k} />
                      <TagPill tag={k.tag} />
                      {spacesOf(k, spaces).length > 0 && (
                        <span title={t('space.group')} style={{ flex: 'none', display: 'flex' }}>
                          <GlobeIcon size={13} />
                        </span>
                      )}
                      <span
                        style={{
                          marginLeft: 'auto',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {store ? <BotState m={m} agents={agents} /> : (m?.name ?? t('ticket.unassigned'))}
                      </span>
                    </span>
                  </button>
                  {store && <TicketEdits store={store} ticket={k} members={members} />}
                </div>
              )
            })}
          </section>
        )
      })}
    </div>
  )
}
