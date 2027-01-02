import { Activity, CheckCircle, CircleStop, Clock, Hourglass, MessageCircle, PauseCircle, RotateCw } from 'lucide-react'
import { useId, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import { deriveRunPulse, pulseKinds, pulseTime, type PulseEvent, type RunPulseProps } from './run-pulse.js'
import './run-pulse.css'

export { deriveRunPulse } from './run-pulse.js'
export type { PulseEvent, PulseEventKind, RunPulseProps, RunPulseStatus } from './run-pulse.js'

const icons = {
  working: Activity,
  quiet: Clock,
  waiting: MessageCircle,
  'rate-limited': Hourglass,
  retrying: RotateCw,
  stopped: CircleStop,
  done: CheckCircle,
  stalled: PauseCircle,
}

type Result = ReturnType<typeof deriveRunPulse>
function Tape({ p, info }: { p: RunPulseProps; info: Result }) {
  const { t } = useI18n()
  const { now, windowMs = 90000, clockStepMs = 1000 } = p
  const { ordered, lastEvent, expectedGapMs } = info
  const id = useId()
  const [cursor, setCursor] = useState(p.defaultSelectedId ?? null)
  const selected = p.selectedId === undefined ? cursor : p.selectedId
  const index = ordered.findIndex((e) => e.id === selected)
  const current = ordered[index] ?? lastEvent
  const describe = (e: PulseEvent) => [pulseTime(e.at), t(`pulse.${e.kind}`), e.label].filter(Boolean).join(' · ')
  const select = (e: PulseEvent | null) => {
    setCursor(e?.id ?? null)
    p.onSelect?.(e)
  }
  function key(e: KeyboardEvent) {
    const pos = index < 0 ? ordered.length - 1 : index
    switch (e.key) {
      case 'ArrowLeft':
        select(ordered[Math.max(0, pos - 1)] ?? null)
        break
      case 'ArrowRight':
        select(ordered[Math.min(ordered.length - 1, pos + 1)] ?? null)
        break
      case 'Home':
        select(ordered[0] ?? null)
        break
      case 'End':
        select(lastEvent ?? null)
        break
      case 'Escape':
        select(null)
        break
      default:
        return
    }
    e.stopPropagation()
    e.preventDefault()
  }
  const span = Math.max(1, windowMs)
  return (
    <>
      {' '}
      <div
        className="pulse-tape"
        role="group"
        tabIndex={0}
        onKeyDown={key}
        aria-label={t('pulse.title')}
        aria-describedby={id}
      >
        <span className="pulse-band" style={{ width: Math.min(1, expectedGapMs / span) * 100 + '%' }} />
        {ordered
          .filter((e) => now - e.at <= span)
          .map((e) => (
            <button
              key={e.id}
              type="button"
              tabIndex={-1}
              data-kind={e.kind}
              aria-label={describe(e)}
              aria-pressed={current === e}
              style={{ right: ((now - e.at) / span) * 100 + '%', transitionDuration: Math.max(0, clockStepMs) + 'ms' }}
              onClick={() => select(e)}
            />
          ))}
      </div>
      <div id={id} className="pulse-hidden">
        {t('pulse.keys')}
        <ol>
          {ordered.map((e) => (
            <li key={e.id}>{describe(e)}</li>
          ))}
        </ol>
      </div>
      {current && (
        <div className="pulse-readout" aria-live={index >= 0 ? 'polite' : 'off'}>
          {describe(current)}
        </div>
      )}
    </>
  )
}
function Recovery(p: RunPulseProps) {
  const { t } = useI18n()
  const { status, now } = p
  return (
    <>
      {' '}
      {status === 'rate-limited' && (
        <div>
          {p.limit
            ? t('pulse.resumeAt', { when: p.limit.label, time: pulseTime(p.limit.resumesAt - now) })
            : t('pulse.unknown')}
        </div>
      )}
      {status === 'retrying' && p.retry && (
        <div>
          {t('pulse.attempt', { n: p.retry.attempt, total: p.retry.of })} {p.retry.cause}
        </div>
      )}
    </>
  )
}
function Details({ p, info }: { p: RunPulseProps; info: Result }) {
  const { t } = useI18n()
  const { status = 'working', now } = p
  const { stalled, lastEvent, gapMs, expectedGapMs } = info
  const state = stalled ? 'stalled' : status
  const Icon = icons[state]
  const label = (e: PulseEvent) => e.label || t(`pulse.${e.kind}`)
  const stop = status === 'stopped' ? p.stop : undefined
  const last = stop?.lastAction ?? (lastEvent && label(lastEvent))
  const heading = stop ? t(`pulse.${stop.by}`) : t(`pulse.${state}`)
  return (
    <>
      {' '}
      <strong role="status" aria-live="polite" aria-atomic="true">
        <Icon aria-hidden size={16} />
        {heading}
      </strong>
      {stalled && (
        <div>{t('pulse.gap', { seconds: Math.floor(gapMs / 1000), usual: Math.ceil(expectedGapMs / 1000) })}</div>
      )}
      {status === 'working' && !lastEvent && <div>{t('pulse.empty', { seconds: Math.floor(now / 1000) })}</div>}
      {['working', 'quiet', 'retrying'].includes(state) && p.activity && <div>{p.activity}</div>}
      {status === 'waiting' && <div>{p.waiting?.question}</div>}
      <Recovery {...p} />
      {stop && (
        <div>
          {stop.cause} {stop.kept}
        </div>
      )}
      {(stalled || stop) && last && <div>{t('pulse.last', { label: last })}</div>}
    </>
  )
}
function Actions({ p, stalled }: { p: RunPulseProps; stalled: boolean }) {
  const { t } = useI18n()
  const { status = 'working', stop } = p
  return (
    <div className="pulse-actions">
      {stalled && p.onNudge && (
        <button type="button" onClick={p.onNudge}>
          {t('pulse.nudge')}
        </button>
      )}
      {status === 'waiting' && p.onOpen && (
        <button type="button" onClick={p.onOpen}>
          {t('pulse.open')}
        </button>
      )}
      {status !== 'done' && !stop && status !== 'stopped' && p.onStop && (
        <button type="button" onClick={p.onStop}>
          {t('pulse.stop')}
        </button>
      )}
      {status === 'stopped' && stop && stop.by !== 'policy' && stop.canResume !== false && p.onResume && (
        <button type="button" onClick={p.onResume}>
          {t('pulse.resume')}
        </button>
      )}
    </div>
  )
}
export function RunPulse(p: RunPulseProps & { children?: ReactNode }) {
  const { t } = useI18n()
  const { now, status = 'working' } = p
  const info = deriveRunPulse(p.events, now, p.expectedGapMs, status)
  const { stalled, counts, ratePerMin } = info
  const state = stalled ? 'stalled' : status
  return (
    <section className="run-pulse" aria-label={p.title ?? t('pulse.title')} data-state={state}>
      {(p.title || p.source) && <small>{[p.title, p.source].filter(Boolean).join(' · ')}</small>}
      <Details p={p} info={info} />
      <Tape p={p} info={info} />{' '}
      <div className="pulse-summary">
        {pulseKinds.map((kind) => (
          <span key={kind} data-kind={kind}>
            {t(`pulse.${kind}`)} {counts[kind]}
          </span>
        ))}
        <span>{t('pulse.elapsed', { time: pulseTime(now) })}</span>
        <span>{t('pulse.rate', { rate: ratePerMin })}</span>
      </div>
      {p.children}
      <Actions p={p} stalled={stalled} />
    </section>
  )
}
