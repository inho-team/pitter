import { useContext } from 'react'
import { RequestChannels, ticketRuns } from '../workflow/request-runs.js'
import { usePitter, type PitterStore } from '../api/store.js'
import type { MessageKey } from '../i18n/en.js'
import { useI18n } from '../i18n/index.js'
import { runBadge } from '../workflow/kinds.js'
import { displayWorkflow } from '../workflow/template-labels.js'

type Props = { store: PitterStore; ticketId: string; afterSave(go: () => void): void }

export function TicketRuns({ store, ticketId, afterSave }: Props) {
  const { t, lang } = useI18n()
  const data = useContext(RequestChannels)
  const runs = usePitter(store, (s) => s.runs)
  const workflows = usePitter(store, (s) => s.workflows)
  const members = usePitter(store, (s) => s.members)
  const tickets = usePitter(store, (s) => s.tickets)
  const linked = ticketRuns(data, runs ?? [], tickets, ticketId)
    .sort((a, b) => b.startedAt - a.startedAt)
    .flatMap((run) => {
      const flow = workflows.find((w) => w.id === run.workflowId)
      return flow ? [{ flow, run }] : []
    })
  if (!linked.length) return null
  return (
    <section
      aria-label={t('wf.recentRuns')}
      style={{ display: 'grid', justifyItems: 'start', gap: 4, maxHeight: 140, overflowY: 'auto', fontSize: 13 }}
    >
      <b>{t('wf.recentRuns')}</b>
      {linked.map(({ flow, run }) => (
        <button
          key={run.id}
          className="room-link"
          onClick={() => afterSave(() => store.selectProcess(flow.id, run.id))}
        >
          {displayWorkflow(lang, flow, members).name} · #{run.number} ·{' '}
          {t(runBadge(run.status, run.queued).key as MessageKey)}
        </button>
      ))}
    </section>
  )
}
