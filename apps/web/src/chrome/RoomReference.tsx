import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { roomReference } from '@pitter/app-core/github'
import type { ChannelMessage } from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'
import { CloseIcon } from '../theme/icons.js'
import type { RoomViewModel } from './use-room-view.js'
import './room-reference.css'

type Selection = { id: string; trigger: HTMLButtonElement }
const Preview = createContext<{ id?: string; open: (selection: Selection) => void } | null>(null)

export function RoomReference({ message }: { message: ChannelMessage }) {
  const { t } = useI18n()
  const preview = useContext(Preview)
  const ref = roomReference(message.text)
  if (!ref) return null
  return (
    <aside className="room-reference">
      <small>github.com</small>
      <strong>{ref.label}</strong>
      <a href={ref.pull ? ref.url + '/files' : ref.url} target="_blank" rel="noreferrer">
        {ref.pull ? t('ticket.changes') : ref.url}
      </a>
      {preview && (
        <button
          className="room-preview-trigger"
          aria-expanded={preview.id === message.id}
          onClick={(e) => preview.open({ id: message.id, trigger: e.currentTarget })}
        >
          {t('room.linkDetails')}
        </button>
      )}
    </aside>
  )
}

export function ReferenceLayout({ model, children }: { model: RoomViewModel; children: ReactNode }) {
  const { messages, roomId, thread, p, t, lang } = model
  const scope = JSON.stringify([roomId, thread])
  const [selection, select] = useState<Selection & { scope: string }>()
  const closeButton = useRef<HTMLButtonElement>(null)
  const message = selection && messages.find((m) => m.id === selection.id)
  const ref = message && roomReference(message.text)
  const root = message && messages.find((m) => m.id === message.threadId && m !== message)
  if (selection && (selection.scope !== scope || p.visible === false || !ref)) select(undefined)
  const open = (next: Selection) => select(next.id === message?.id ? undefined : { ...next, scope })
  useLayoutEffect(() => {
    if (selection) closeButton.current?.focus({ preventScroll: true })
  }, [selection])
  const close = () => {
    select(undefined)
    selection?.trigger.focus({ preventScroll: true })
  }
  return (
    <div className="room-split">
      <div className="room-conversation">
        <Preview.Provider value={{ id: message?.id, open }}>{children}</Preview.Provider>
      </div>
      {message && ref && (
        <aside
          className="room-preview"
          aria-label={ref.label}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return
            event.stopPropagation()
            close()
          }}
        >
          <header>
            <strong>github.com</strong>
            <button ref={closeButton} aria-label={t('add.close')} onClick={close}>
              <CloseIcon />
            </button>
          </header>
          <h3>{ref.label}</h3>
          <b>{message.name || t('channel.me')}</b>
          <time dateTime={new Date(message.at).toISOString()}>{new Date(message.at).toLocaleString(lang)}</time>
          {root && <blockquote>{root.text}</blockquote>}
          <a href={ref.url} target="_blank" rel="noreferrer">
            {t('report.open')}
          </a>
          {ref.pull && (
            <a href={ref.url + '/files'} target="_blank" rel="noreferrer">
              {t('ticket.changes')}
            </a>
          )}
        </aside>
      )}
    </div>
  )
}
