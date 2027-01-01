import { GitHubPullRequestUrl, type Ticket } from '@pitter/protocol'
import { useState } from 'react'
import type { PitterStore } from '../api/store.js'
import './ticket-edits.css'
import { TicketActivity } from './TicketActivity.js'
import { useI18n } from '../i18n/index.js'

type Jump = ((link: string) => void) | undefined
function Reference({ link, jump }: { link: string; jump: Jump }) {
  const { t } = useI18n()
  return jump && link.startsWith('#message-') ? (
    <button type="button" className="room-link" onClick={() => jump(link)}>
      {t('ticket.sourceMessage')}
    </button>
  ) : null
}
export function TicketComments({
  store,
  ticket,
  onMessage,
}: {
  onMessage?: Jump
  store: PitterStore | undefined
  ticket: Ticket | undefined
}) {
  const { t } = useI18n()
  const [text, setText] = useState('')
  const [active, setActive] = useState<string>()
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
      <Reference link={ticket.link} jump={onMessage} />
      {store?.client?.tickets?.events ? (
        <div>
          <button
            type="button"
            className="ui-btn"
            aria-pressed={active !== ticket.id}
            onClick={() => setActive(undefined)}
          >
            {t('ticket.comments')}
          </button>
          <button
            type="button"
            className="ui-btn"
            aria-pressed={active === ticket.id}
            onClick={() => setActive(ticket.id)}
          >
            {t('ticketActivity.title')}
          </button>
        </div>
      ) : (
        <strong>{t('ticket.comments')}</strong>
      )}
      {active === ticket.id && store ? (
        <TicketActivity key={ticket.id} store={store} ticket={ticket} />
      ) : (
        ticket.comments?.map((c) => (
          <div key={c.id} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            {c.authorName && <strong>{c.authorName} · </strong>}
            {GitHubPullRequestUrl.safeParse(c.body).success ? (
              <a href={c.body} target="_blank" rel="noreferrer">
                {c.body}
              </a>
            ) : onMessage ? (
              c.body.replace(/\n#message-[^\s]+$/, '')
            ) : (
              c.body
            )}
            <Reference link={c.body.slice(c.body.lastIndexOf('\n') + 1)} jump={onMessage} />
          </div>
        ))
      )}
      {store && (
        <>
          <textarea
            aria-label={t('ticket.comments')}
            placeholder={t('ticket.commentHint')}
            maxLength={2000}
            disabled={pending}
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={2}
            className="ui-input ticket-comment"
          />
          <button
            className="ui-btn"
            type="button"
            style={{ justifySelf: 'end' }}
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
