import { formatDateTime } from '@pitter/protocol'
import { useEffect, useRef, useState } from 'react'
import type { TrendCountry, TrendsChange, TrendsState, TrendResults } from '@pitter/protocol'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { ActionButton } from '../theme/ActionButton.js'
import { card } from './SettingsControls.js'

type Client = PitterClient['trends']
const split = (s: string) =>
  s
    .split(',')
    .map((word) => word.trim())
    .filter(Boolean)
function Filters({ row, busy, change }: { row: TrendCountry; busy: boolean; change: (change: TrendsChange) => void }) {
  const { t, lang } = useI18n()
  const [include, setInclude] = useState(row.includeKeywords.join(', '))
  const [exclude, setExclude] = useState(row.excludeKeywords.join(', '))
  const save = (includeKeywords: string[], excludeKeywords: string[]) =>
    change({ op: 'filters', code: row.code, includeKeywords, excludeKeywords })
  const date = (n: number) => formatDateTime(n, lang)
  return (
    <section style={{ ...card, padding: 14 }}>
      <div className="prefs-title">
        <strong>{lang === 'ko' ? row.nameKo : row.nameEn}</strong>
        <button
          disabled={busy || row.error === 'unsupported'}
          onClick={() => change({ op: 'refresh', code: row.code })}
        >
          {t('settings.trendRefresh')}
        </button>
      </div>
      {row.error && (
        <p role="status">
          {t(
            row.error === 'limited'
              ? 'settings.trendLimited'
              : row.error === 'unsupported'
                ? 'settings.trendUnsupported'
                : 'settings.trendUnavailable',
          )}
        </p>
      )}
      {row.fetchedAt !== null ? (
        <p>{t('settings.trendFetched', { time: date(row.fetchedAt) })}</p>
      ) : (
        !row.error && <p>{t('settings.trendWaiting')}</p>
      )}
      {row.lastAttemptAt !== null && <div>{t('settings.trendLast', { time: date(row.lastAttemptAt) })}</div>}
      {row.nextAttemptAt !== null && <div>{t('settings.trendNext', { time: date(row.nextAttemptAt) })}</div>}
      <div className="prefs-list">
        <label>
          <span>{t('settings.trendInclude')}</span>
          <input type="text" value={include} onChange={(e) => setInclude(e.target.value)} />
        </label>
        <label>
          <span>{t('settings.trendExclude')}</span>
          <input type="text" value={exclude} onChange={(e) => setExclude(e.target.value)} />
        </label>
      </div>
      <div className="cleanup-actions">
        <button
          disabled={busy}
          onClick={() => setExclude([...new Set([...split(exclude), ...split(t('settings.trendWords'))])].join(', '))}
        >
          {t('settings.trendExample')}
        </button>
        <button disabled={busy} onClick={() => save(split(include), split(exclude))}>
          {t('settings.trendSave')}
        </button>
        <button
          disabled={busy}
          onClick={() => {
            setInclude('')
            setExclude('')
            save([], [])
          }}
        >
          {t('settings.trendReset', { n: row.excluded })}
        </button>
      </div>
    </section>
  )
}

function Preview({ results }: { results: TrendResults }) {
  const { t, lang } = useI18n()
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      {results.purpose === 'market' && <p>{t('settings.trendWarning')}</p>}
      {!results.items.length && <p>{t('settings.trendNone')}</p>}
      {results.items.map((item) => (
        <article key={item.title} style={{ ...card, padding: 14, overflowWrap: 'anywhere' }}>
          <strong dir="auto">{item.title}</strong> · {item.traffic}
          <div>
            {item.countries.join(' · ')} · {item.languages.join(', ')} ·{' '}
            {formatDateTime(Date.parse(item.publishedAt), lang)} {item.stale && t('settings.trendStale')}
          </div>
          {item.news.map((story, index) => (
            <div key={index}>
              <a href={story.url} target="_blank" rel="noopener noreferrer" dir="auto">
                {story.title}
              </a>{' '}
              {story.source}
            </div>
          ))}
        </article>
      ))}
    </div>
  )
}

export function TrendsPanel({ client, onDevices }: { client: Client; onDevices?: () => void }) {
  const { t, lang } = useI18n()
  const [state, set] = useState<TrendsState>()
  const [query, search] = useState('')
  const [results, show] = useState<TrendResults>()
  const [purpose, choose] = useState<TrendResults['purpose']>('video')
  const [busy, pending] = useState(false)
  const [failed, fail] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const [attempt, retry] = useState(0)
  const latest = useRef(0)
  useEffect(() => {
    if (!client || busy) return
    let live = true
    async function load(api: NonNullable<Client>) {
      const turn = ++latest.current
      try {
        const data = await api.state()
        const cards = data.enabled ? await api.items(purpose) : undefined
        if (live && turn === latest.current) {
          set(data)
          show(cards)
          fail(false)
        }
      } catch {
        if (live && turn === latest.current) fail(true)
      }
    }
    void load(client)
    const timer = setInterval(() => void load(client), 30000)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [busy, client, purpose, attempt])
  async function change(input: TrendsChange) {
    if (!client || busy) return
    latest.current++
    setSaveFailed(false)
    pending(true)
    try {
      set(await client.state(input))
      show(undefined)
      fail(false)
    } catch {
      setSaveFailed(true)
    } finally {
      pending(false)
    }
  }
  if (client && !state && !failed) return <p role="status">{t('hostPrefs.loading')}</p>
  if (!client || !state)
    return (
      <section className="prefs-group settings-notice">
        <p>{t('settings.trendIntro')}</p>
        <p role="alert">{t('settings.trendFailed')}</p>
        <div className="cleanup-actions">
          <ActionButton
            variant="primary"
            disabled={!client}
            onClick={() => {
              fail(false)
              retry((n) => n + 1)
            }}
          >
            {t('settings.trendRetry')}
          </ActionButton>
          {onDevices && <ActionButton onClick={onDevices}>{t('settings.trendDevices')}</ActionButton>}
        </div>
      </section>
    )
  const toggle = (row: TrendCountry) => void change({ op: 'toggle', code: row.code, enabled: !row.enabled })
  const filtered = state.countries.filter((row) =>
    [row.nameEn, row.nameKo, row.code].some((value) => value.toLowerCase().includes(query.trim().toLowerCase())),
  )
  const enabled = state.countries.filter((row) => row.enabled)
  return (
    <section className="prefs-group cleanup-form" style={{ display: 'grid', gap: 12 }}>
      <p>{t('settings.trendIntro')}</p>
      {(failed || saveFailed) && <p role="alert">{t('settings.trendFailed')}</p>}
      <div className="prefs-list">
        <label>
          <span>{t('settings.trendInterval')}</span>
          <input
            key={state.intervalMinutes}
            type="number"
            min={30}
            max={60}
            disabled={busy}
            defaultValue={state.intervalMinutes}
            onBlur={(e) => {
              const minutes = e.target.valueAsNumber
              if (Number.isInteger(minutes) && minutes >= 30 && minutes <= 60 && minutes !== state.intervalMinutes)
                void change({ op: 'interval', minutes })
              else e.target.value = String(state.intervalMinutes)
            }}
          />
        </label>
        <label>
          <span>{t('settings.trendFind')}</span>
          <input type="text" value={query} onChange={(e) => search(e.target.value)} />
        </label>
      </div>
      <div className="cleanup-actions">
        {['KR', 'US', 'JP'].map((code) => {
          const row = state.countries.find((r) => r.code === code)!
          return (
            <button key={code} disabled={busy} aria-pressed={row.enabled} onClick={() => toggle(row)}>
              {row.enabled ? '✓ ' : ''}
              {code}
            </button>
          )
        })}
      </div>
      <div className="prefs-list" style={{ maxHeight: 200, overflowY: 'auto' }}>
        {!filtered.length && <p>{t('settings.trendNoCountry')}</p>}
        {filtered.map((row) => (
          <label key={row.code}>
            <span>
              {lang === 'ko' ? row.nameKo : row.nameEn} · {row.code}
            </span>
            <input type="checkbox" checked={row.enabled} disabled={busy} onChange={() => toggle(row)} />
          </label>
        ))}
      </div>
      {!enabled.length ? (
        <p>{t('settings.trendEmpty')}</p>
      ) : (
        <>
          <div className="cleanup-actions">
            {(['video', 'market'] as const).map((p) => (
              <button key={p} aria-pressed={p === purpose} disabled={busy || p === purpose} onClick={() => choose(p)}>
                {t(p === 'video' ? 'settings.trendIdeas' : 'settings.trendMarket')}
              </button>
            ))}
          </div>
          {results?.purpose === purpose && <Preview results={results} />}
          {enabled.map((row) => (
            <Filters key={row.code} row={row} busy={busy} change={change} />
          ))}
        </>
      )}
    </section>
  )
}
