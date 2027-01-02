import { ticketKey, type CliTask, type CliTaskState, type Ticket } from '@pitter/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import './task-board.css'

type Action = { id: string; action: 'stop' | 'close' | 'decide'; version: number; answer?: string }

const REFRESH_MS = 30_000
const OPEN: readonly CliTaskState[] = ['question', 'waiting', 'blocked', 'starting', 'working']
const isOpen = (r: CliTask) => r.now === 'attention' || OPEN.includes(r.state)

/** Work handed to other agents, above the ticket groups. Takes no space until there is some. */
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
  const [rows, setRows] = useState<CliTask[]>([])
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  // A slow background read must not overwrite the list an action returned.
  const turn = useRef(0)
  const read = useCallback(
    async (action?: Action) => {
      if (!api) return
      const mine = ++turn.current
      if (action) setBusy(true)
      try {
        const next = await api(action, !action)
        if (mine !== turn.current) return
        setRows(next)
        setFailed(false)
      } catch {
        if (mine === turn.current) setFailed(true)
      } finally {
        if (action) setBusy(false)
      }
    },
    [api],
  )
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) void read()
    }
    refresh()
    const timer = setInterval(refresh, REFRESH_MS)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [read])
  if (!rows.length && !failed) return null
  const sorted = [...rows].sort((a, b) => b.updatedAt - a.updatedAt)
  const open = sorted.filter(isOpen)
  const finished = sorted.filter((r) => !isOpen(r))
  const row = (r: CliTask) => (
    <TaskRow
      key={r.id}
      task={r}
      after={r.after && (rows.find((x) => x.id === r.after)?.title ?? r.after)}
      ticket={tickets.find((x) => ticketKey(x) === r.ticket)}
      busy={busy}
      act={(action, answer) => void read({ action, id: r.id, version: r.updatedAt, ...(answer ? { answer } : {}) })}
      onOpen={onOpen}
    />
  )
  return (
    <section className="tasks">
      <h3>
        {t('tasks.title')} {open.length > 0 && <span>{open.length}</span>}
      </h3>
      {failed && (
        <p role="alert" className="tasks-error">
          {t('tasks.error')}
          <button type="button" className="ui-btn small" disabled={busy} onClick={() => void read()}>
            {t('compare.retry')}
          </button>
        </p>
      )}
      {open.map(row)}
      {finished.length > 0 && (
        <details className="ui-more">
          <summary>
            {t('tasks.finished')} <small>{finished.length}</small>
          </summary>
          <div className="tasks-finished">{finished.map(row)}</div>
        </details>
      )}
    </section>
  )
}

function TaskRow({
  task: r,
  after,
  ticket,
  busy,
  act,
  onOpen,
}: {
  task: CliTask
  after: string | undefined
  ticket: Ticket | undefined
  busy: boolean
  act(action: Action['action'], answer?: string): void
  onOpen(id: string): void
}) {
  const { t } = useI18n()
  const running = r.state === 'working' || r.state === 'waiting'
  const closable = !running && !r.terminal && !r.chatClosed && !['starting', 'blocked', 'dropped'].includes(r.state)
  const gate = r.state === 'waiting' && r.gate && !r.gate.answer ? r.gate : undefined
  return (
    <article className="task" data-state={r.now === 'attention' ? 'attention' : r.state}>
      <div className="task-head">
        <b>{r.title}</b>
        {(running || closable) && (
          <button
            type="button"
            className="ui-btn small"
            disabled={busy}
            onClick={() => act(running ? 'stop' : 'close')}
          >
            {t(running ? 'tasks.stop' : 'tasks.close')}
          </button>
        )}
      </div>
      <p className="task-meta">
        <span className="task-state">{t(`tasks.${r.state}`)}</span>
        {[r.agent, r.host, r.group].filter(Boolean).map((x) => (
          <span key={x}>{x}</span>
        ))}
      </p>
      {after && (
        <p className="task-meta">
          {t('tasks.after')} · {after}
        </p>
      )}
      {r.now === 'attention' && <p className="task-note">{t('tasks.attention')}</p>}
      {gate && (
        <div className="task-gate">
          <p>{gate.question}</p>
          {gate.options.map((a) => (
            <button type="button" className="ui-btn small" key={a} disabled={busy} onClick={() => act('decide', a)}>
              {a}
            </button>
          ))}
        </div>
      )}
      {ticket && (
        <button type="button" className="task-ticket" onClick={() => onOpen(ticket.id)}>
          <span className="mono">{r.ticket}</span>
          <span>{ticket.title}</span>
        </button>
      )}
    </article>
  )
}
