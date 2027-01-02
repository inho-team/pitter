import { Select } from '../theme/pick.js'
import { CloseIcon } from '../theme/icons.js'
import { IconButton } from './parts.js'
import { ActionButton } from '../theme/ActionButton.js'
import { DeleteConfirm } from '../theme/DeleteConfirm.js'
import { TicketComments } from '../ticket/TicketComments.js'
import { TicketLinks } from '../ticket/TicketLinks.js'
import { layers } from '../theme/layers.js'
import {
  ticketStatusChoices,
  ticketKey,
  type BrowserSpaceView,
  type Member,
  type Ticket,
  type TicketStatus,
} from '@pitter/protocol'
import { useState, type ReactNode } from 'react'
import { useI18n, type Translate } from '../i18n/index.js'
import { useTicketDraft, type TicketDraft } from '../ticket/TicketDialog.js'
import { TicketSpaces } from '../ticket/TicketSpaces.js'
import { Sheet } from './NewTabSheet.js'
import './phone-sheets.css'

/** The mobile ticket sheet (not in the mockup, so designed here). Same fields as the desktop dialog; status is a four-part segment. */
import type { PitterStore } from '../api/store.js'
function actionLabel(t: Translate, ticket: Ticket | undefined, assignee: Member | undefined) {
  if (!ticket) return
  if (ticket.thread) return t('room.thread')
  if (ticket.session) return t('room.details')
  if (assignee) return t('ticket.startWith', { name: assignee.name })
}

export function TicketSheet(p: {
  store?: PitterStore
  ticket?: Ticket
  status?: TicketStatus
  members: Member[]
  onSave(d: TicketDraft): Promise<void>
  onDelete(): Promise<void>
  onStart(): void
  onClose(): void
  /** The open ticket was deleted on another screen (keeps the input and only blocks saving). */
  gone?: boolean
  /** Agent browser spaces. Shows only those of this ticket. */
  spaces?: BrowserSpaceView[]
  onSpace?(id: string): void
}) {
  const { t } = useI18n()
  const { d, clean, update, changed } = useTicketDraft(p.ticket, p.status)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const assignee = p.members.find((m) => m.id === d.assigneeId)
  const action = actionLabel(t, p.ticket, assignee)
  const run = (fn: () => Promise<void>, after: () => void) => {
    setBusy(true)
    fn().then(after, () => setBusy(false))
  }
  /** If there are edits, saves them before opening the space. If they cannot be saved, stays as is. */
  const openSpace = (id: string) => {
    const go = () => {
      p.onSpace?.(id)
      p.onClose()
    }
    if (!changed) return go()
    if (!busy && clean.title && !p.gone) run(() => p.onSave(clean), go)
  }
  const row = (label: string, el: ReactNode) => (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <span className="ui-label">{label}</span>
      {el}
    </label>
  )
  return (
    <Sheet
      title={p.ticket ? ticketKey(p.ticket) : p.gone ? t('ticket.goneTitle') : t('ticket.new')}
      onClose={p.onClose}
      zIndex={layers.dialog}
    >
      <div className="phone-ticket" style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: '0 8px' }}>
        <IconButton label={t('add.close')} onClick={p.onClose} style={{ position: 'absolute', right: 10, top: 6 }}>
          <CloseIcon size={17} />
        </IconButton>
        {p.gone && <p style={{ margin: 0, fontSize: 14, color: 'var(--redtext)' }}>{t('ticket.gone')}</p>}
        {row(
          t('ticket.title'),
          <input
            maxLength={200}
            value={d.title}
            onChange={(e) => update({ title: e.target.value })}
            className="ui-input touch"
          />,
        )}
        {row(
          t('ticket.body'),
          <textarea
            placeholder={t('ticket.bodyHint')}
            maxLength={8000}
            rows={4}
            value={d.body}
            onChange={(e) => update({ body: e.target.value })}
            className="ui-input touch"
          />,
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span className="ui-label">{t('ticket.statusLabel')}</span>
          <div
            role="group"
            aria-label={t('ticket.statusLabel')}
            style={{
              display: 'flex',
              gap: 4,
              padding: 3,
              borderRadius: 12,
              background: 'var(--bg)',
              border: '1px solid var(--line2)',
            }}
          >
            {ticketStatusChoices(p.ticket).map((s) => (
              <button
                key={s}
                aria-pressed={d.status === s}
                onClick={() => update({ status: s })}
                style={{
                  flex: 1,
                  minHeight: 44,
                  borderRadius: 8,
                  fontSize: 13,
                  background: d.status === s ? 'var(--active)' : 'transparent',
                  color: d.status === s ? 'var(--text)' : 'var(--text4)',
                }}
              >
                {t(`ticket.status.${s}`)}
              </button>
            ))}
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
          {row(
            t('ticket.tag'),
            <input
              maxLength={24}
              value={d.tag}
              onChange={(e) => update({ tag: e.target.value })}
              className="ui-input touch"
            />,
          )}
          {row(
            t('ticket.assignee'),
            <Select
              large
              aria-label={t('ticket.assignee')}
              value={d.assigneeId ?? ''}
              onChange={(id) => update({ assigneeId: id || null })}
              options={[
                { value: '', label: t('ticket.unassigned') },
                ...p.members.map((m) => ({ value: m.id, label: m.name })),
              ]}
            />,
          )}
        </div>
        <TicketLinks ticket={p.ticket} />
        <Dispatch ticket={p.ticket} />
        <TicketComments store={p.store} ticket={p.ticket} />
        {p.ticket && <TicketSpaces ticket={p.ticket} spaces={p.spaces ?? []} onOpen={openSpace} />}
        {p.ticket && !confirm && (
          <button className="phone-delete" onClick={() => setConfirm(true)}>
            {t('ticket.delete')}
          </button>
        )}
        <div className="phone-actions">
          {confirm && p.ticket ? (
            <DeleteConfirm
              size="touch"
              question={t('ticket.deleteConfirm', { key: ticketKey(p.ticket) })}
              busy={busy}
              onCancel={() => setConfirm(false)}
              onDelete={() => run(p.onDelete, p.onClose)}
            />
          ) : (
            <>
              {action && (
                <ActionButton
                  disabled={busy || !clean.title || p.gone}
                  onClick={() =>
                    run(
                      () => p.onSave(clean),
                      () => {
                        p.onStart()
                        p.onClose()
                      },
                    )
                  }
                  size="touch"
                >
                  {action}
                </ActionButton>
              )}
              <ActionButton
                disabled={busy || !clean.title || p.gone}
                onClick={() => run(() => p.onSave(clean), p.onClose)}
                variant="primary"
                size="touch"
                style={{ flexGrow: 2 }}
              >
                {p.ticket || p.gone ? t('member.save') : t('ticket.create')}
              </ActionButton>
            </>
          )}
        </div>
      </div>
    </Sheet>
  )
}

function Dispatch({ ticket }: { ticket: Ticket | undefined }) {
  const { t } = useI18n()
  if (!ticket?.dispatch || ticket.thread || ticket.session) return null
  return <p role="status">{t(`ticket.dispatch.${ticket.dispatch}`)}</p>
}
