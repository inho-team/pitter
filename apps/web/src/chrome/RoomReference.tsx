import { roomReference } from '@pitter/app-core/github'
import { useI18n } from '../i18n/index.js'

export function RoomReference({ text }: { text: string }) {
  const { t } = useI18n()
  const ref = roomReference(text)
  if (!ref) return null
  return (
    <aside className="room-reference">
      <small>github.com</small>
      <strong>{ref.label}</strong>
      <a href={ref.pull ? ref.url + '/files' : ref.url} target="_blank" rel="noreferrer">
        {ref.pull ? t('ticket.changes') : ref.url}
      </a>
    </aside>
  )
}
