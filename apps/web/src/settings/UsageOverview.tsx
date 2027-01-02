import {
  formatDateTime,
  totalUsageCost,
  dashboardEngines,
  usageEngines,
  type HostSummary,
  type UsageCost,
  type UsageSpend,
  type UsageRouting,
} from '@pitter/protocol'
import { useEffect, useState } from 'react'
import { useI18n, type Translate } from '../i18n/index.js'
import { usePitterSettings, usePitterUsage } from './SettingsProvider.js'
import { useNow } from './useNow.js'

function usd(t: Translate, c: UsageCost) {
  return c.usd === null
    ? '—'
    : '$' +
        c.usd.toFixed(2) +
        (c.inferred ? ' ' + t('usage.estimated') : '') +
        (c.partial ? ' ' + t('usage.incomplete') : '')
}
export function UsageOverview({ hosts }: { hosts: HostSummary[] }) {
  const { t, lang } = useI18n()
  const { settings } = usePitterSettings()
  const { readSpend, usage } = usePitterUsage()
  const ids = hosts.map((h) => h.id).join('\n')
  const [rows, setRows] = useState<Record<string, UsageSpend[]>>({})
  const now = useNow(30000)
  const period = Math.floor(now / 300000)
  useEffect(() => {
    if (!readSpend || !ids) return
    let live = true
    for (const id of ids.split('\n'))
      void readSpend(id)
        .then(
          (r) => r.spend ?? [],
          () => [],
        )
        .then((data) => {
          if (live) setRows((old) => ({ ...old, [id]: data }))
        })
    return () => {
      live = false
    }
  }, [ids, readSpend, period])
  const groups = hosts.flatMap((h) => {
    const u = usage[h.id]
    return dashboardEngines(!u || u instanceof Error ? [] : u.engines).map((e) => {
      if (e.status !== 'ok' || !e.updatedAt || e.updatedAt > now || now - e.updatedAt > 900000) return 'unknown'
      const active = e.windows.filter((w) => !w.resetsAt || w.resetsAt > now)
      if (!active.length) return 'unknown'
      if (active.some((w) => w.usedPercent >= 100)) return 'spent'
      const r = settings.usage.routing
      return active.some(
        (w) => w.kind !== 'monthly' && w.usedPercent >= (w.kind === 'weekly' ? (r?.weekly ?? 85) : (r?.session ?? 90)),
      )
        ? 'near'
        : 'ready'
    })
  })
  const periods = ['today', 'week', 'month'] as const
  const all = hosts.flatMap((h) => (rows[h.id]?.length ? rows[h.id] : [undefined]))
  return (
    <div className={all.some(Boolean) ? 'usage-card' : 'usage-summary'}>
      <div className="usage-badges">
        {(['ready', 'near', 'spent', 'unknown'] as const).map(
          (k, i) =>
            groups.includes(k) && (
              <span
                key={k}
                title={k === 'unknown' ? t('usage.unknownHint') : undefined}
                style={{ color: ['var(--green)', 'var(--hash)', 'var(--redtext)', 'var(--muted)'][i] }}
              >
                {t(`usage.${k}`)} {groups.filter((v) => v === k).length}
              </span>
            ),
        )}
      </div>
      {groups.includes('unknown') && <small>{t('usage.unknownHint')}</small>}
      {periods
        .filter((k) => all.some((row) => row?.[k].usd != null))
        .map((k) => (
          <div key={k}>
            {t(`usage.${k}`)} ·{' '}
            {usd(t, totalUsageCost(all.map((s) => s?.[k] ?? { usd: null, partial: true, inferred: false })))}
          </div>
        ))}
      {all.some(Boolean) && <small>{t('usage.costHint')}</small>}
      {hosts
        .filter((h) => rows[h.id]?.length)
        .map((h) => (
          <details key={h.id} className="ui-more">
            <summary>
              {h.name} · {t('usage.byTask')}
            </summary>
            {rows[h.id]?.map((s) => (
              <div key={s.provider} style={{ marginTop: 12, overflowWrap: 'anywhere' }}>
                <b>{s.provider}</b> · {periods.map((k) => t(`usage.${k}`) + ' ' + usd(t, s[k])).join(' · ')}
                {!!s.recent.length && (
                  <table style={{ width: '100%', textAlign: 'left', fontSize: 12 }}>
                    <thead>
                      <tr>
                        <th>{t('usage.job')}</th>
                        <th>{t('usage.countTokens')}</th>
                        <th>USD</th>
                      </tr>
                    </thead>
                    <tbody>
                      {s.recent.map((r, i) => (
                        <tr key={i}>
                          <td>
                            {r.label}
                            <br />
                            <small>{formatDateTime(Date.parse(r.at), lang)}</small>
                          </td>
                          <td>{r.tokens.toLocaleString()}</td>
                          <td>{usd(t, r.cost)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            ))}
          </details>
        ))}
    </div>
  )
}

export function UsagePolicy() {
  const { settings, patch } = usePitterSettings()
  const { t } = useI18n()
  const [draft, set] = useState<UsageRouting>(
    settings.usage.routing ?? { session: 90, weekly: 85, order: [...usageEngines], consent: false, notify: true },
  )
  const saved = JSON.stringify(settings.usage.routing) === JSON.stringify(draft)
  const change = (v: Partial<UsageRouting>) => {
    set({ ...draft, ...v })
  }
  const model = draft.model
  return (
    <form
      className="usage-card usage-policy"
      onSubmit={(e) => {
        e.preventDefault()
        void patch({ usage: { routing: draft } })
      }}
    >
      <b>{t('usage.policy')}</b>
      {(['session', 'weekly'] as const).map((k) => (
        <label key={k}>
          <span>{t(`usage.window.${k}`)}</span>
          <input
            className="ui-input small"
            type="number"
            min={1}
            max={100}
            required
            value={draft[k]}
            onChange={(e) => change({ [k]: Number(e.target.value) })}
          />
          %
        </label>
      ))}
      <span>{t('usage.order')}</span>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {draft.order.map((agent, i) => (
          <select
            key={i}
            aria-label={t('usage.order') + ' ' + (i + 1)}
            value={agent}
            onChange={(e) => {
              const order = [...draft.order]
              const j = order.findIndex((x) => x === e.target.value)
              order[i] = order[j]!
              order[j] = agent
              change({ order, consent: false })
            }}
          >
            {draft.order.map((k) => (
              <option key={k} value={k}>
                {t(`engine.${k}`)}
              </option>
            ))}
          </select>
        ))}
      </div>
      <label>
        <input type="checkbox" checked={draft.consent} onChange={(e) => change({ consent: e.target.checked })} />
        {t('usage.consent')}
      </label>
      <label>
        <input type="checkbox" checked={draft.notify} onChange={(e) => change({ notify: e.target.checked })} />
        {t('usage.notifySwitch')}
      </label>
      <label>
        <input
          type="checkbox"
          checked={!!model}
          onChange={(e) => change({ model: e.target.checked ? { engine: 'claude', from: '', to: '' } : undefined })}
        />
        {t('usage.fallback')}
      </label>
      {model && (
        <>
          <select
            aria-label={t('usage.fallback')}
            value={model.engine}
            onChange={(e) => change({ model: { engine: usageEngines[e.target.selectedIndex]!, from: '', to: '' } })}
          >
            {usageEngines.map((k) => (
              <option key={k} value={k}>
                {t(`engine.${k}`)}
              </option>
            ))}
          </select>
          {(['from', 'to'] as const).map((k) => (
            <label key={k}>
              <span>{t(`usage.${k}`)}</span>
              <input
                className="ui-input small"
                required
                maxLength={120}
                pattern={'[a-zA-Z0-9][a-zA-Z0-9._:\\/\\-]*'}
                value={model[k]}
                onChange={(e) => change({ model: { ...model, [k]: e.target.value } })}
              />
            </label>
          ))}
        </>
      )}
      <button
        type="submit"
        className="ui-btn primary"
        style={{ justifySelf: 'start', alignSelf: 'flex-start' }}
        disabled={!settings.usage.handoff}
      >
        {t(saved ? 'usage.saved' : 'usage.apply')}
      </button>
    </form>
  )
}
