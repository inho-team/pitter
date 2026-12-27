import type { Ticket } from '@pitter/protocol'
import { useState } from 'react'
import type { PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'

export function TicketComments({ store, ticket }: { store: PitterStore | undefined; ticket: Ticket | undefined }) {
  const { t } = useI18n()
  const [text, setText] = useState('')
  const [pending, setPending] = useState(false)
  async function post() {
    if (!ticket || !store || pending || !text.trim()) return
    setPending(true)
    try {
      await store.commentTicket(ticket.id, text.trim())
      setText('')
    } catch {
      /* The store reports the failure. Keep the draft for retry. */
    } finally {
      setPending(false)
    }
  }
  if (!ticket) return null
  return (
    <section aria-label={t('ticket.comments')} style={{ display: 'grid', gap: 8, minWidth: 0 }}>
      <strong>{t('ticket.comments')}</strong>
      {ticket.comments?.map((c) => (
        <div key={c.id} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          {c.authorName && <strong>{c.authorName} · </strong>}
          {c.body}
        </div>
      ))}
      {store && (
        <>
          <textarea
            aria-label={t('ticket.comments')}
            maxLength={2000}
            disabled={pending}
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={2}
            style={{
              minWidth: 0,
              width: '100%',
              boxSizing: 'border-box',
              padding: 10,
              background: 'var(--bg)',
              color: 'var(--text)',
              border: '1px solid var(--line2)',
              borderRadius: 8,
              fontSize: 16,
              resize: 'vertical',
            }}
          />
          <button
            className="ui-btn"
            type="button"
            style={{ minHeight: 44, justifySelf: 'end' }}
            disabled={pending || !text.trim()}
            onClick={() => void post()}
          >
            {t('ticket.commentAdd')}
          </button>
        </>
      )}
    </section>
  )
}
