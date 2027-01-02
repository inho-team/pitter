import { branchLabel, triggerLabel } from './labels.js'
import type { WorkflowRun, WorkflowNode } from '@pitter/protocol'
import type { MessageKey } from '../i18n/en.js'
import { useI18n, type Translate, reviewReply, serverText } from '../i18n/index.js'
import { useState } from 'react'
import { ChevronDown } from '../theme/icons.js'
import { useNow } from '../settings/useNow.js'
import { BadgePill, runBadge } from './kinds.js'
import './canvas.css'

type Props = {
  runs: WorkflowRun[]
  selected?: string
  onSelect(id: string): void
  onCancel(runId: string): void
}

function age(t: Translate, ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000))
  if (m < 60) return t('wf.age.min', { n: m })
  const h = Math.round(m / 60)
  return h < 24 ? t('wf.age.hour', { n: h }) : t('wf.age.day', { n: Math.round(h / 24) })
}

/** A run that waits for a person. It sits above the canvas, apart from the run history. */
export function RunAsk(p: {
  nodes: WorkflowNode[]
  run: WorkflowRun | undefined
  onDecide(runId: string, option: string): void
}) {
  const { t } = useI18n()
  const { run } = p
  if (!run?.need) return null
  const { need } = run
  return (
    <section className="wf-ask" aria-label={t('wf.ask')}>
      <strong>{need.prompt}</strong>
      {need.options.map((o, i) => (
        <button
          key={o}
          className={`ui-btn small${/^reject/i.test(o) ? ' danger' : i === 0 ? ' primary' : ''}`}
          onClick={() => p.onDecide(run.id, o)}
        >
          {branchLabel(
            t,
            p.nodes.find((n) => n.id === need.nodeId),
            o,
          )}
        </button>
      ))}
    </section>
  )
}

/** The bottom line: the shown run, with the other recent runs one press away. */
export function RunsBar({ runs, selected, onSelect, onCancel }: Props) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const now = useNow(30_000)
  const list = [...runs]
    .sort((a, b) => b.number - a.number)
    .filter((r, i) => i < 6 || r.id === selected || (r.kind === 'dag' && r.phase !== 'closed'))
  const cur = runs.find((r) => r.id === selected)
  const shown = open ? list : cur ? [cur] : list.slice(0, 1)
  const live = cur && (cur.status === 'running' || cur.status === 'waiting')
  return (
    <section
      aria-label={t('wf.recentRuns')}
      style={{
        minHeight: 40,
        maxHeight: '38vh',
        overflow: 'auto',
        padding: '6px 16px',
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 16,
        borderTop: '1px solid var(--line)',
        background: 'var(--panel)',
        fontSize: 12,
        color: 'var(--muted)',
      }}
    >
      <span style={{ fontWeight: 600, color: 'var(--text3)' }}>{t('wf.recentRuns')}</span>
      {list.length === 0 && <span>{t('wf.noRuns')}</span>}
      {shown.map((r) => (
        <button
          key={r.id}
          aria-pressed={r.id === selected}
          onClick={() => {
            onSelect(r.id)
            setOpen(false)
          }}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            height: 26,
            padding: '0 8px',
            borderRadius: 8,
            background: r.id === selected ? 'var(--active)' : 'transparent',
            color: 'var(--muted)',
            fontSize: 12,
          }}
        >
          <span style={{ fontFamily: 'var(--mono, monospace)', color: 'var(--text3)' }}>#{r.number}</span>
          {r.space && <span title={r.space.hostId}>{r.space.worktreeId.split(/[\\/]/).at(-1)}</span>}
          <BadgePill badge={runBadge(r.status, r.queued)} label={t(runBadge(r.status, r.queued).key as MessageKey)} />
          <span>
            {t('wf.runMeta', {
              trigger: r.kind === 'dag' ? 'DAG · ' + t(`dag.${r.phase}`) : triggerLabel(t, r.trigger),
              age: age(t, (r.endedAt ?? now) - r.startedAt),
            })}
          </span>
        </button>
      ))}
      {list.length > 1 && (
        <button
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          style={{ display: 'flex', alignItems: 'center', gap: 4, height: 26, padding: '0 6px', borderRadius: 8 }}
        >
          {t(open ? 'wf.lessRuns' : 'wf.moreRuns')}
          <ChevronDown size={11} style={{ transform: open ? 'rotate(180deg)' : 'none' }} />
        </button>
      )}
      {cur?.followUp && (
        <b role="status" style={{ color: 'var(--purple)' }}>
          {t('wf.follow')} {cur.followUp.number} · {cur.followUp.from} → {cur.followUp.to}
        </b>
      )}
      {cur?.followUpStop && <span>{t(`wf.stop.${cur.followUpStop}`)}</span>}
      {!!cur?.replies?.length && (
        <details style={{ maxHeight: '32vh', overflow: 'auto', maxWidth: '100%' }}>
          <summary style={{ cursor: 'pointer' }}>
            {t('wf.results')} · {cur.replies.length}
          </summary>
          {cur.replies.map((r, i) => (
            <div
              key={i}
              style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', padding: 10, color: 'var(--text)' }}
            >
              {r.requestedBy ? (
                <>
                  <strong style={{ color: 'var(--purple)' }}>
                    {t('wf.follow')} · {r.requestedBy} → {r.name}
                  </strong>
                  <div style={{ color: 'var(--muted)', marginBlock: 5 }}>{r.question}</div>
                </>
              ) : (
                <strong>{r.name}</strong>
              )}
              <div>{reviewReply(r.text)}</div>
            </div>
          ))}
        </details>
      )}
      {cur?.error && <span style={{ color: 'var(--redtext)' }}>{serverText(cur.error)}</span>}
      {live && (
        <button
          onClick={() => onCancel(cur.id)}
          style={{
            marginLeft: 'auto',
            height: 26,
            padding: '0 10px',
            borderRadius: 8,
            fontSize: 12,
            border: '1px solid var(--line2)',
          }}
        >
          {t('wf.cancelRun')}
        </button>
      )}
    </section>
  )
}
