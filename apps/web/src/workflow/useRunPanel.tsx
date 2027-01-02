import { useState } from 'react'
import type { WorkflowRun, Workflow } from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'
import { DagPanel, type DagControls } from './DagPanel.js'
import { RunAsk, RunsBar } from './RunsBar.js'
type Options = {
  tickets?: Pick<import('@pitter/protocol').Ticket, 'id' | 'assigneeId'>[]
  workflow: Workflow
  runs: WorkflowRun[]
  initialRun?: string | undefined
  dag?: DagControls
  spaces?: { hostId: string; worktreeId: string; label: string }[]
  onDecide(runId: string, option: string): Promise<void>
  onCancelRun(runId: string): Promise<void>
}
/** 이 실행 기록 중 처음 고를 것: 결정을 기다리는 것, 없으면 가장 새것. */
function firstRun(runs: WorkflowRun[]): string | undefined {
  return (runs.find((r) => r.need) ?? [...runs].sort((a, b) => b.number - a.number)[0])?.id
}

export function useRunPanel(p: Options, dirty: boolean) {
  const { t } = useI18n()
  const wf = p.workflow
  const [runId, setRunId] = useState<string | undefined>(p.initialRun)
  const [dagView, setDagView] = useState<'new' | 'detail' | 'hidden'>(p.initialRun ? 'detail' : 'hidden')
  const [previousRun, setPreviousRun] = useState(p.initialRun)
  if (previousRun !== p.initialRun) {
    setPreviousRun(p.initialRun)
    setRunId(p.initialRun)
    setDagView(p.initialRun ? 'detail' : 'hidden')
  }
  const runs = p.runs.filter((r) => r.workflowId === wf.id)
  const shownRun = runs.find((r) => r.id === runId) ?? runs.find((r) => r.id === firstRun(runs))
  const dagRun = dagView === 'detail' && shownRun?.kind === 'dag' ? shownRun : undefined

  const select = (id: string) => {
    setRunId(id)
    setDagView('detail')
  }
  const startButton = p.dag && (
    <button className="ui-btn small" disabled={dirty} onClick={() => setDagView('new')}>
      {t('dag.new')}
    </button>
  )
  const panel =
    p.dag && (dagRun || dagView === 'new') ? (
      <DagPanel
        key={dagRun?.id ?? 'new'}
        controls={p.dag}
        workflowId={wf.id}
        run={dagRun}
        spaces={p.spaces ?? []}
        close={() => setDagView('hidden')}
        select={select}
      />
    ) : null
  const bar = (
    <RunsBar
      runs={runs}
      {...(shownRun ? { selected: shownRun.id } : {})}
      onSelect={select}
      onCancel={(id) => void p.onCancelRun(id).catch(() => {})}
    />
  )
  const ask = <RunAsk nodes={wf.nodes} run={shownRun} onDecide={(id, o) => void p.onDecide(id, o).catch(() => {})} />
  const assigneeId = p.tickets?.find((ticket) => ticket.id === shownRun?.ticketId)?.assigneeId
  return { runs, shownRun, assigneeId, panel, ask, bar, startButton }
}
