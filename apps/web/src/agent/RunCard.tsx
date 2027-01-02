import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronDown, Circle, CircleStop, CircleX, LoaderCircle, SkipForward } from 'lucide-react'
import { useI18n } from '../i18n/index.js'
import { ChatFile } from './ChatFiles.js'
import { Link } from './Link.js'
import { pulseTime } from './run-pulse.js'
import type { Artifact, RunState, Step } from './run-card-model.js'
import './run-card.css'

type Props = {
  title: string
  announceEnd?: boolean
  status: RunState
  steps: Step[]
  artifacts?: Artifact[]
  linesOpen?: boolean
  defaultLinesOpen?: boolean
  onLinesOpenChange?: (open: boolean) => void
  onOpenArtifact?: (item: Artifact) => void
  onPause?: () => void
  onResume?: () => void
  onApprove?: () => void
  onDeny?: () => void
  onStop?: () => void
  onRetry?: () => void
  children?: ReactNode
}
const icons = {
  done: Check,
  failed: CircleX,
  stopped: CircleStop,
  running: LoaderCircle,
  pending: Circle,
  skipped: SkipForward,
}

function Chip({ item, onOpen }: { item: Artifact; onOpen: Props['onOpenArtifact'] }) {
  const content = (
    <>
      {item.label}
      {item.meta && <small> {item.meta}</small>}
    </>
  )
  return (
    <span className="run-chip">
      {onOpen ? (
        <button type="button" onClick={() => onOpen(item)}>
          {content}
        </button>
      ) : item.path ? (
        <ChatFile target={{ path: item.path }} detected>
          {content}
        </ChatFile>
      ) : item.href ? (
        <Link href={item.href}>{content}</Link>
      ) : (
        content
      )}
    </span>
  )
}

function Row({ step, card, files }: { step: Step; card: Props; files: Artifact[] | undefined }) {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState(card.defaultLinesOpen ?? false)
  const open = card.linesOpen ?? expanded
  const id = useId()
  const Icon = icons[step.status]
  const canExpand = step.status === 'running' && !!step.lines?.length
  return (
    <li data-step={step.status}>
      <Icon size={16} aria-hidden />
      <div>
        <span className="sr-only">{t(`runCard.${step.status}`)} </span>
        {canExpand ? (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={id}
            onClick={() => {
              setExpanded(!open)
              card.onLinesOpenChange?.(!open)
            }}
          >
            {step.label} <ChevronDown aria-hidden size={15} />
          </button>
        ) : (
          step.label
        )}
        {step.durationMs !== undefined && <small> · {pulseTime(step.durationMs)}</small>}
        {canExpand && (
          <div id={id} hidden={!open}>
            {open && <pre>{step.lines?.join('\n')}</pre>}
          </div>
        )}
        {files?.map((a) => (
          <Chip key={a.id} item={a} onOpen={card.onOpenArtifact} />
        ))}
      </div>
    </li>
  )
}

export function RunCard(p: Props) {
  const { t } = useI18n()
  const { steps } = p
  const byStep = new Map<string, Artifact[]>()
  for (const item of p.artifacts ?? []) {
    if (!item.stepId) continue
    const group = byStep.get(item.stepId) ?? []
    group.push(item)
    byStep.set(item.stepId, group)
  }
  const list = useRef<HTMLOListElement>(null)
  const current = steps.find((s) => s.status === 'running')?.id
  useLayoutEffect(() => {
    const el = list.current
    if (!el || el.contains(document.activeElement)) return
    const row = el.querySelector<HTMLElement>('[data-step="running"]')
    if (row && row.offsetTop + row.offsetHeight > el.clientHeight) el.scrollTop = row.offsetTop
  }, [current])
  const count = steps.filter((s) => s.status === 'done').length
  const summary = t('runCard.steps', { count, total: steps.length })
  return (
    <section className="run-card" aria-label={p.title}>
      <header>
        <strong>{p.title}</strong>
        <span>{summary}</span>
      </header>
      {!!steps.length && (
        <div
          role="progressbar"
          aria-label={p.title}
          aria-valuemin={0}
          aria-valuemax={steps.length}
          aria-valuenow={count}
          aria-valuetext={summary}
        >
          {steps.map((s) => (
            <span key={s.id} data-done={s.status === 'done'} />
          ))}
        </div>
      )}
      <ol ref={list}>
        {steps.map((step) => (
          <Row key={step.id} step={step} card={p} files={byStep.get(step.id)} />
        ))}
      </ol>
      {!!p.artifacts?.length && (
        <div className="run-files">
          {p.artifacts.map((a) => (
            <Chip key={a.id} item={a} onOpen={p.onOpenArtifact} />
          ))}
        </div>
      )}
      {p.children}
      <Controls {...p} />
    </section>
  )
}

function Controls(p: Props) {
  const { status } = p
  const { t } = useI18n()
  const text = t(`runCard.${status}`)
  const ended = status === 'done' || status === 'failed' || status === 'stopped'
  const stop = useRef<HTMLButtonElement>(null)
  const footer = useRef<HTMLDivElement>(null)
  const intent = useRef<'stop' | 'retry' | null>(null)
  const initial = useRef(status)
  const [announcement, setAnnouncement] = useState('')
  useLayoutEffect(() => {
    if (initial.current === status) return
    initial.current = status
    setAnnouncement(ended ? text : '')
    if (intent.current === 'stop' && ended) footer.current?.focus()
    if (intent.current === 'retry' && status === 'running') stop.current?.focus()
    if (status !== 'queued') intent.current = null
  }, [ended, status, text])
  return (
    <>
      <div className="run-controls" ref={footer} tabIndex={-1}>
        <strong role={status === 'needs-approval' ? 'alert' : undefined}>{text}</strong>
        {status === 'running' && p.onPause && (
          <button type="button" onClick={p.onPause}>
            {t('runCard.pause')}
          </button>
        )}
        {status === 'paused' && p.onResume && (
          <button type="button" onClick={p.onResume}>
            {t('pulse.resume')}
          </button>
        )}
        {(status === 'running' || status === 'paused') && p.onStop && (
          <button
            type="button"
            ref={stop}
            onClick={() => {
              intent.current = 'stop'
              p.onStop?.()
            }}
          >
            {t('pulse.stop')}
          </button>
        )}
        {(status === 'failed' || status === 'stopped') && p.onRetry && (
          <button
            type="button"
            onClick={() => {
              intent.current = 'retry'
              p.onRetry?.()
            }}
          >
            {t('agent.visual.retry')}
          </button>
        )}
        {status === 'needs-approval' && p.onDeny && (
          <button type="button" onClick={p.onDeny}>
            {t('approval.deny')}
          </button>
        )}
        {status === 'needs-approval' && p.onApprove && (
          <button type="button" onClick={p.onApprove}>
            {t('approval.approve')}
          </button>
        )}
      </div>
      {p.announceEnd !== false && (
        <span role="status" aria-atomic="true" className="sr-only">
          {announcement}
        </span>
      )}
    </>
  )
}
