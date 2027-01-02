import { formatDateTime, usageEngines, type EngineUsage, type UsageWindow } from '@pitter/protocol'
import { EngineMark } from '../agent/EngineMark.js'
import { useI18n } from '../i18n/index.js'
import { barColor, clampPercent } from './appearance.js'
import { planText, resetText } from './usage-text.js'
import { useNow } from './useNow.js'
import { InfoTip } from '../theme/InfoTip.js'
import './usage.css'

/** One usage bar (section 4.9: label and % row, h6 bar, reset text). compact is mobile (section 5.13: reset beside the label). */
export function UsageBar({ w, compact, when }: { w: UsageWindow; compact?: boolean; when?: string | undefined }) {
  const { t } = useI18n()
  const pct = clampPercent(w.usedPercent)
  const color = barColor(pct)
  const now = useNow(30_000)
  const reset = when ? t('usage.resets', { when }) : resetText(t, w, now)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', fontSize: compact ? 13 : 12, color: 'var(--text3)' }}>
        <span>{t(`usage.window.${w.kind}`)}</span>
        {compact && reset && <span style={{ marginLeft: 8, fontSize: 12, color: 'var(--muted)' }}>{reset}</span>}
        <span className="mono" style={{ marginLeft: 'auto', fontWeight: 500, color }}>
          {pct}%
        </span>
      </div>
      <div style={{ height: 6, borderRadius: 3, background: 'var(--line)', overflow: 'hidden' }}>
        <div style={{ width: `${pct}%`, height: '100%', borderRadius: 3, background: color }} />
      </div>
      {/* Keeps the row even when the reset time is unknown so the bars line up. */}
      {!compact && <span className="usage-reset">{reset}</span>}
    </div>
  )
}

/** Engine card header: mark, name, state, plan. With steady, keeps that row even when the plan is unknown. */
export function EngineHead({ e, size, steady }: { e: EngineUsage; size: number; steady?: boolean }) {
  const { t } = useI18n()
  const ok = e.status === 'ok'
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
      <EngineMark agent={e.engine} size={size} style={{ borderRadius: 8, fontSize: size >= 36 ? 16 : 14 }} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
        <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 8 }}>
          <span style={{ fontSize: 15, fontWeight: 600 }}>{t(`engine.${e.engine}`)}</span>
          <span
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 5,
              fontSize: 12,
              color: ok ? 'var(--green)' : 'var(--muted)',
            }}
          >
            <span style={{ width: 6, height: 6, borderRadius: 3, background: ok ? 'var(--green)' : 'var(--muted2)' }} />
            {ok ? t('usage.connected') : t('usage.notConnected')}
          </span>
        </span>
        {(steady || e.plan || e.error) && (
          <span
            style={{
              fontSize: 12,
              minHeight: '1.5em',
              color: 'var(--muted)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: e.error ? 'normal' : 'nowrap',
            }}
          >
            {e.error
              ? t(/401|unauthorized/i.test(e.error) ? 'usage.signInAgain' : 'usage.loadFailed')
              : e.plan && planText(e.plan)}
          </span>
        )}
      </div>
    </div>
  )
}

/** Weekly is always on the left and 5-hour on the right. Monthly takes the weekly place on plans without a weekly limit. */
export function usageSlots(windows: UsageWindow[]): [UsageWindow | undefined, UsageWindow | undefined] {
  const of = (kind: UsageWindow['kind']) => windows.find((w) => w.kind === kind)
  const long = of('weekly') ?? of('monthly')
  return [long, of('session') ?? (long?.kind === 'weekly' ? of('monthly') : undefined)]
}

function staleUsage(e: EngineUsage, now: number) {
  return e.status !== 'ok' || !e.updatedAt || e.updatedAt > now || now - e.updatedAt > 900000
}

const forecastOf = (w: UsageWindow, stale: boolean, now: number) =>
  !stale && w.forecastAt && w.forecastAt > now ? w.forecastAt : undefined
const shownWindows = (e: EngineUsage) => (e.windows.length > 2 ? e.windows : usageSlots(e.windows))

/** The engine card in settings. Space is reserved even without a plan or limits, so the cards match in height and bars. */
export function UsageCard({ e, compact = false, said }: { e: EngineUsage; compact?: boolean; said?: Said }) {
  const { t, lang } = useI18n()
  const now = useNow(30000)
  const stale = staleUsage(e, now)
  const slots = shownWindows(e)
  return (
    <div className="usage-card">
      <EngineHead e={e} size={36} steady={!compact} />
      {/* A card that could not be read already says so beside its name. */}
      {!compact && !e.error && (e.status === 'error' || (stale && !said?.stale)) && (
        <small>{t(e.status === 'error' ? 'usage.readError' : 'usage.stale')}</small>
      )}
      <div className="usage-slots">
        {slots.some(Boolean) ? (
          slots.map((w, i) => {
            const forecast = w && forecastOf(w, stale, now)
            return w ? (
              <div key={w.kind}>
                <UsageBar w={w} when={w.resetsAt ? formatDateTime(w.resetsAt, lang) : undefined} />
                <small>
                  {forecast
                    ? t('usage.forecast') + ' ' + formatDateTime(forecast, lang)
                    : !compact && !said?.samples && t('usage.samples')}
                </small>
              </div>
            ) : (
              <div key={i} className="usage-slot" />
            )
          })
        ) : (
          <>
            <div className="usage-slot">{t('usage.none')}</div>
            <div className="usage-slot" />
          </>
        )}
      </div>
    </div>
  )
}

/** Sentences the device already says once for all of its cards. */
type Said = { stale: boolean; samples: boolean }

/** A sentence moves above the cards only when it holds for every one of them. Otherwise each card or limit keeps its own. */
function saidOnce(engines: EngineUsage[], now: number): Said {
  const stale = engines.map((e) => staleUsage(e, now))
  const forecasts = engines.flatMap((e, i) =>
    shownWindows(e).flatMap((w) => (w ? [forecastOf(w, stale[i]!, now)] : [])),
  )
  return {
    stale: stale.length > 1 && stale.every(Boolean),
    samples: forecasts.length > 1 && !forecasts.some(Boolean),
  }
}

export function DeviceCards({ engines, compact = false }: { engines: EngineUsage[]; compact?: boolean }) {
  const now = useNow(30000)
  const { t, lang } = useI18n()
  const updated = engines.flatMap((e) => (e.updatedAt ? [e.updatedAt] : []))
  const said = compact ? undefined : saidOnce(engines, now)
  if (compact && !engines.length) return <p className="mobile-shared-hint">{t('usage.none')}</p>
  return (
    <>
      {compact && engines.some((e) => e.status === 'ok' && staleUsage(e, now)) && (
        <p className="mobile-shared-hint">{t('usage.stale')}</p>
      )}
      {updated.length > 0 && (
        <p className={compact ? 'mobile-shared-hint' : 'ui-hint'}>
          {/* The oldest reading, so that the line never claims more than every card has. */}
          {t('usage.updatedAt', { time: formatDateTime(Math.min(...updated), lang) })}
        </p>
      )}
      {said?.stale && <p className="ui-hint">{t('usage.stale')}</p>}
      {said?.samples && (
        <p className="ui-hint">
          {t('usage.samples')}
          <InfoTip text={t('usage.samplesHint')} />
        </p>
      )}
      {usageEngines.map((engine) => {
        const row = engines.find((e) => e.engine === engine)
        if (!row && compact) return null
        return row ? (
          <UsageCard key={engine} e={row} compact={compact} {...(said ? { said } : {})} />
        ) : (
          <div className="usage-card" key={engine}>
            {t(`engine.${engine}`)} · {t('usage.none')}
          </div>
        )
      })}
    </>
  )
}
