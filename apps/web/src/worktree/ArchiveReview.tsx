import { createContext, useContext } from 'react'
import { ticketKey, type ChannelMessage, type Ticket } from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'
import { threadKey, type ArchiveCandidate } from './archive-candidates.js'

export const ArchiveReview = createContext<{ archive: Map<string, ArchiveCandidate>; review: () => void } | null>(null)

type Props = { thread: ChannelMessage } | { ticket: Ticket; afterSave: (go: () => void) => void }

export function ArchiveLink(props: Props) {
  const context = useContext(ArchiveReview)
  const { t } = useI18n()
  if (!context?.archive.size) return null
  const { archive, review } = context
  const source = 'thread' in props ? threadKey(props.thread) : ticketKey(props.ticket)
  const places = [...archive.values()].filter((a) => ('thread' in props ? a.threads : a.tickets).includes(source))
  if (!places.length) return null
  return (
    <div
      className="archive-link"
      style={{
        fontSize: 12,
        color: 'var(--muted)',
        overflowWrap: 'anywhere',
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 6,
      }}
    >
      {places.map((a) => a.location).join(', ')}
      <button
        type="button"
        className="ui-btn small"
        aria-haspopup="dialog"
        title={t('tidy.reviewHint')}
        onClick={() => ('thread' in props ? review() : props.afterSave(review))}
      >
        {t('tidy.candidate')} · {t('tidy.view')}
      </button>
    </div>
  )
}
