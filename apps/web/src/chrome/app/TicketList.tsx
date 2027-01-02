import { KanbanIcon, PlusIcon } from '../../theme/icons.js'
import { ScopeSwitch } from '../../ticket/room-tickets.js'
import { TicketsPanel } from '../../ticket/TicketsPanel.js'
import { type AppModel } from './model.js'

/** Tickets in the left panel: the open count, which tickets to show, the board and a new ticket. */
export function TicketList({ model }: { model: AppModel }) {
  const { t, store, ticketScope, newRoomTicket, members, agents, browserSpaces, setTicketAt } = model
  const open = ticketScope.tickets.filter((k) => k.status !== 'done').length
  return (
    <>
      <div className="tool-actions">
        <h2>
          {t('right.tickets')} <span className="tool-count">{open}</span>
        </h2>
        <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <ScopeSwitch scope={ticketScope} />
          <button aria-label={t('ticket.board')} title={t('ticket.board')} onClick={() => model.openView('board')}>
            <KanbanIcon size={15} />
          </button>
          <button aria-label={t('ticket.new')} title={t('ticket.new')} onClick={newRoomTicket}>
            <PlusIcon size={15} />
          </button>
        </span>
      </div>
      <div className="tool-body">
        <TicketsPanel
          store={store}
          tickets={ticketScope.tickets}
          onNew={newRoomTicket}
          members={members}
          agents={agents}
          spaces={browserSpaces}
          onOpen={(id) => setTicketAt({ id })}
        />
      </div>
    </>
  )
}
