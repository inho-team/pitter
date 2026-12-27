import { ticketKey, type CliTask, type Ticket } from '@pitter/protocol'
import { useState } from 'react'
import type { PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'

export function TaskBoard({
  store,
  tickets,
  onOpen,
}: {
  store: PitterStore
  tickets: Ticket[]
  onOpen(id: string): void
}) {
  const api = store.client.tickets.board
  const { t } = useI18n()
  const [rows, set] = useState<CliTask[]>([])
  const [busy, working] = useState(false)
  const [error, failed] = useState(false)
  if (!api) return null
  async function refresh(action?: Parameters<NonNullable<typeof api>>[0]) {
    working(true)
    failed(false)
    try {
      set(await api!(action))
    } catch {
      failed(true)
    } finally {
      working(false)
    }
  }
  return (
    <details
      style={{ padding: 8 }}
      onToggle={(e) => {
        if (e.currentTarget.open) void refresh()
      }}
    >
      <summary>{t('tasks.title')}</summary>
      <button className="ui-btn" disabled={busy} onClick={() => void refresh()}>
        {t('tidy.refresh')}
      </button>
      {error && <p role="alert">{t('tasks.error')}</p>}
      {!busy && !error && !rows.length && <p>{t('tasks.empty')}</p>}
      {rows.map((r) => {
        const ticket = tickets.find((x) => ticketKey(x) === r.ticket)
        const act = (action: 'stop' | 'close' | 'decide', answer?: string) =>
          void refresh({ action, id: r.id, version: r.updatedAt, ...(answer ? { answer } : {}) })
        return (
          <section
            key={r.id}
            style={{ borderBottom: '1px solid var(--line2)', paddingBlock: 12, overflowWrap: 'anywhere' }}
          >
            <strong>{r.title}</strong> · {r.agent} · {t(`tasks.${r.state}`)}
            <div>
              {r.group} {r.host}
            </div>
            {ticket && (
              <button className="ui-btn" onClick={() => onOpen(ticket.id)}>
                {r.ticket} · {ticket.title}
              </button>
            )}
            {r.after && (
              <div>
                {t('tasks.after')} {rows.find((x) => x.id === r.after)?.title ?? r.after}
              </div>
            )}
            {r.now === 'attention' && <p>{t('tasks.attention')}</p>}
            {r.state === 'waiting' && r.gate && !r.gate.answer && (
              <div>
                {r.gate.question}
                {r.gate.options.map((a, i) => (
                  <button className="ui-btn" key={i} disabled={busy} onClick={() => act('decide', a)}>
                    {a}
                  </button>
                ))}
              </div>
            )}
            {r.state === 'working' || r.state === 'waiting' ? (
              <button className="ui-btn" disabled={busy} onClick={() => act('stop')}>
                {t('tasks.stop')}
              </button>
            ) : (
              !r.terminal &&
              !r.chatClosed &&
              !['starting', 'blocked', 'dropped'].includes(r.state) && (
                <button className="ui-btn" disabled={busy} onClick={() => act('close')}>
                  {t('tasks.close')}
                </button>
              )
            )}
          </section>
        )
      })}
    </details>
  )
}
