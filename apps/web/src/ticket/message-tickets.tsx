import {
  messagePlace,
  sortTickets,
  ticketKey,
  type ChannelMessage,
  type ChannelSnapshot,
  type Ticket,
} from '@pitter/protocol'
import { useRef, useState } from 'react'
import { ContextMenu } from '../chrome/ContextMenu.js'
import type { MenuItem } from '../chrome/tab-menu.js'
import { useI18n } from '../i18n/index.js'
import { DialogFrame } from '../theme/DialogFrame.js'
import { TextInput } from '../theme/field.js'
import { finds } from '../theme/find.js'
import { DotsIcon, TicketsIcon } from '../theme/icons.js'
import { layers } from '../theme/layers.js'
import { context, messageAnchor, type MessageActions } from './room-tickets.js'
import { TicketChanges } from './TicketChanges.js'
import { TicketLinks } from './TicketLinks.js'
import { TicketRuns } from './TicketRuns.js'
import { LIST_ORDER, STATUS_DOT } from './tags.js'
import './message-tickets.css'

type Props = { msg: ChannelMessage; data: ChannelSnapshot; actions: MessageActions }
type Maybe<P extends keyof Props> = Pick<Props, P> & { actions: MessageActions | undefined }

/** The button beside a message. Turns the message into a ticket or quotes it in an existing one. */
export function MessageMenu({ actions, ...p }: Maybe<'msg' | 'data'>) {
  return actions ? <TicketMenu {...p} actions={actions} /> : null
}

function TicketMenu({ msg, data, actions }: Props) {
  const { t, lang } = useI18n()
  const trigger = useRef<HTMLButtonElement>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; keyboard: boolean }>()
  const [linking, setLinking] = useState(false)
  const { store, tickets, index, open } = actions
  const anchor = '#' + messageAnchor(msg)
  const linked = index.get(anchor) ?? []
  const others = tickets.filter((k) => !linked.includes(k))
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
  const items: MenuItem[] = [{ label: t('ticket.fromMessage'), run: create }]
  if (others.length) items.push({ label: t('ticket.connect'), run: () => setLinking(true) })
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="message-more"
        aria-label={t('ticket.messageMore')}
        title={t('ticket.messageMore')}
        aria-haspopup="menu"
        aria-expanded={!!menu}
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect()
          setMenu({ x: rect.left, y: rect.bottom + 4, keyboard: e.detail === 0 })
        }}
      >
        <DotsIcon size={16} />
      </button>
      {menu && (
        <ContextMenu
          {...menu}
          items={items}
          onPicked={() => {
            setMenu(undefined)
            trigger.current?.focus()
          }}
          onDismiss={() => setMenu(undefined)}
        />
      )}
      {linking && (
        <LinkDialog
          tickets={others}
          onPick={(id) => store.commentTicket(id, quote(1999 - anchor.length) + '\n' + anchor)}
          onClose={() => setLinking(false)}
        />
      )}
    </>
  )
}

function LinkDialog({
  tickets,
  onPick,
  onClose,
}: {
  tickets: Ticket[]
  onPick(id: string): Promise<unknown>
  onClose(): void
}) {
  const { t } = useI18n()
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  // Finished tickets go last. New messages rarely belong to them.
  const shown = LIST_ORDER.flatMap((status) => sortTickets(tickets.filter((k) => k.status === status))).filter((k) =>
    finds(ticketKey(k) + ' ' + k.title, query),
  )
  async function pick(id: string) {
    setBusy(true)
    try {
      await onPick(id)
      onClose()
    } catch {
      // The store displays the error. Stay open so the user can try again.
      setBusy(false)
    }
  }
  return (
    <DialogFrame title={t('ticket.connect')} maxWidth={480} zIndex={layers.dialog} onClose={onClose}>
      <div className="ui-form">
        <TextInput
          aria-label={t('field.search')}
          placeholder={t('field.search')}
          hint={t('ticket.connectHint')}
          value={query}
          onChange={setQuery}
          autoFocus
        />
        {shown.length ? (
          <div className="ui-list">
            {shown.map((k) => (
              <button type="button" className="ui-row" key={k.id} disabled={busy} onClick={() => void pick(k.id)}>
                <span>
                  {k.title}
                  <small>
                    {ticketKey(k)} · {t(`ticket.status.${k.status}`)}
                  </small>
                </span>
              </button>
            ))}
          </div>
        ) : (
          <p className="ui-none">{t('field.noMatch')}</p>
        )}
      </div>
    </DialogFrame>
  )
}

/** Tickets already tied to the message. Shows nothing when there are none. */
export function LinkedTickets({ msg, actions }: Maybe<'msg'>) {
  const { t } = useI18n()
  if (!actions) return null
  const { store, index, open } = actions
  return (index.get('#' + messageAnchor(msg)) ?? []).map((k) => (
    <div key={k.id} className="message-ticket">
      <button
        type="button"
        className="message-ticket-link"
        aria-label={[ticketKey(k), k.title, t(`ticket.status.${k.status}`)].join(' · ')}
        onClick={() => open({ id: k.id })}
      >
        <TicketsIcon size={14} />
        <span className="mono">{ticketKey(k)}</span>
        <b>{k.title}</b>
        <small>
          <i style={{ background: STATUS_DOT[k.status] }} aria-hidden />
          {t(`ticket.status.${k.status}`)}
        </small>
      </button>
      <TicketLinks ticket={k} includeComments />
      <TicketRuns store={store} ticketId={k.id} afterSave={(go) => go()} />
      <TicketChanges ticket={k} store={store} />
    </div>
  ))
}
