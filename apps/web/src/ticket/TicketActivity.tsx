import { useContext, useEffect, useState } from 'react'
import {
  TICKET_STATUSES,
  ticketKey,
  type CliTask,
  type Ticket,
  type TicketActivityEvent,
  type TicketEventPage,
} from '@pitter/protocol'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { RequestChannels, ticketRuns } from '../workflow/request-runs.js'
import { displayWorkflow } from '../workflow/template-labels.js'
import { markRead } from './TicketUnread.js'

type Props = { store: PitterStore; ticket: Ticket }
type Row = { key: string; at: number; text: string }

function useActivity({ store, ticket }: Props) {
  const [page, setPage] = useState<TicketEventPage>({ events: [], nextAfter: 0, hasMore: false })
  const [after, advance] = useState(0)
  const [attempt, retry] = useState(0)
  const request = JSON.stringify([ticket.id, ticket.lastEventId, after, attempt])
  const [result, setResult] = useState<{ request: string; state: 'error' | 'ready' }>()
  const state = result?.request === request ? result.state : 'loading'
  const key = ticketKey(ticket)
  const [tasks, update] = useState<CliTask[]>([])
  const [failed, fail] = useState(false)
  const api = store.client.tickets
  useEffect(() => {
    let current = true
    api.events!(ticket.id, after)
      .then((next) => {
        if (!current) return
        setPage((prev) => ({ ...next, events: [...prev.events.filter((e) => e.id <= after), ...next.events] }))
        setResult({ request, state: 'ready' })
      })
      .catch(() => {
        if (current) setResult({ request, state: 'error' })
      })
    return () => {
      current = false
    }
  }, [api, ticket.id, after, request])
  useEffect(() => {
    let current = true
    api
      .board?.(undefined, attempt === 0)
      .then((rows) => {
        if (!current) return
        fail(false)
        update(rows.filter((row) => row.ticket === key))
      })
      .catch(() => {
        if (current) fail(true)
      })
    return () => {
      current = false
    }
  }, [api, key, ticket.lastEventId, attempt])
  useEffect(() => {
    if (state === 'ready') markRead(ticket, page.nextAfter)
  }, [ticket, page, state])
  return { page, state, tasks, failed, refresh: () => retry((n) => n + 1), more: () => advance(page.nextAfter) }
}

function useRows({ store, ticket }: Props, events: TicketActivityEvent[], tasks: CliTask[]) {
  const { t, lang } = useI18n()
  const data = useContext(RequestChannels)
  const members = usePitter(store, (s) => s.members)
  const workflows = usePitter(store, (s) => s.workflows)
  const runs = usePitter(store, (s) => s.runs)
  const tickets = usePitter(store, (s) => s.tickets)
  const name = (id: unknown) => members.find((m) => m.id === id)?.name
  function detail({ kind, data }: TicketActivityEvent) {
    if (kind === 'status') {
      const s = TICKET_STATUSES.find((x) => x === data.to)
      return s && t(`ticket.status.${s}`)
    }
    if (kind === 'reassigned') return data.to ? name(data.to) : t('ticket.unassigned')
    if (kind === 'linked') return data.to
    if (kind === 'commented') return data.body
    if (kind === 'made') return data.title
    return undefined
  }
  const rows: Row[] = events.map((e) => {
    const actor =
      e.actor.name ?? name(e.actor.id) ?? t(e.actor.kind === 'user' ? 'ticketActivity.you' : 'ticketActivity.someone')
    const value = detail(e)
    return {
      key: 'event' + e.id,
      at: e.createdAt,
      text: [actor, t(`ticketActivity.${e.kind}`), typeof value === 'string' ? value : ''].filter(Boolean).join(' · '),
    }
  })
  function add(key: string, title: string, start: number, end?: number) {
    rows.push({ key, at: start, text: t('ticketActivity.started') + ' · ' + title })
    if (end !== undefined) rows.push({ key: key + '-end', at: end, text: t('ticketActivity.finished') + ' · ' + title })
  }
  for (const task of tasks) {
    if (['waiting', 'blocked'].includes(task.state)) continue
    const finished = !['starting', 'working', 'question'].includes(task.state)
    add('task' + task.id, task.title, task.createdAt, finished ? task.updatedAt : undefined)
  }
  for (const run of ticketRuns(data, runs ?? [], tickets, ticket.id)) {
    if (run.queued) continue
    const flow = workflows.find((w) => w.id === run.workflowId)
    const title = flow ? displayWorkflow(lang, flow, members).name : t('wf.recentRuns')
    add('run' + run.id, title + ' #' + run.number, run.startedAt, run.endedAt)
  }
  return rows.sort((a, b) => a.at - b.at)
}

export function TicketActivity(props: Props) {
  const { t, lang } = useI18n()
  const { page, state, tasks, failed, refresh, more } = useActivity(props)
  const rows = useRows(props, page.events, tasks)
  return (
    <section aria-label={t('ticketActivity.title')} style={{ overflowWrap: 'anywhere' }}>
      {rows.map((row) => (
        <div key={row.key} style={{ whiteSpace: 'pre-wrap', paddingBlock: 6, borderBottom: '1px solid var(--line2)' }}>
          <small>{new Date(row.at).toLocaleString(lang)}</small>
          <br />
          {row.text}
        </div>
      ))}
      {state === 'loading' && <p role="status">{t('ticketActivity.loading')}</p>}
      {state === 'ready' && !rows.length && !failed && <p>{t('ticketActivity.empty')}</p>}
      {state === 'ready' && page.hasMore && (
        <button className="ui-btn" type="button" onClick={more}>
          {t('ticketActivity.more')}
        </button>
      )}
      {(state === 'error' || failed) && (
        <p role="alert">{t(state === 'error' ? 'ticketActivity.error' : 'ticketActivity.tasksError')}</p>
      )}
      <button className="ui-btn" type="button" disabled={state === 'loading'} onClick={refresh}>
        {t('tidy.refresh')}
      </button>
    </section>
  )
}
