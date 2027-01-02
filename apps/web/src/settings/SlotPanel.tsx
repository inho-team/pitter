import { useCallback, useEffect, useRef, useState } from 'react'
import type { SlotAction, SlotStatus } from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'
import { Select } from '../theme/pick.js'

export function SlotPanel({ api }: { api?: (action?: SlotAction) => Promise<SlotStatus> }) {
  const { t } = useI18n()
  const [s, set] = useState<SlotStatus & { readAt: number }>()
  const [failed, fail] = useState(false)
  const [busy, lock] = useState(false)
  const revision = useRef(0)
  const update = useCallback(
    async (action?: SlotAction) => {
      if (!api || busy) return
      const rev = ++revision.current
      if (action) lock(true)
      try {
        const next = await api(action)
        if (rev === revision.current) {
          set({ ...next, readAt: Date.now() })
          fail(false)
        }
      } catch {
        if (rev === revision.current) fail(true)
      } finally {
        if (action) lock(false)
      }
    },
    [api, busy],
  )
  useEffect(() => {
    if (!api || busy) return
    const first = setTimeout(() => void update(), 0)
    const timer = setInterval(() => void update(), 5000)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [api, busy, update])
  if (!api) return null
  return (
    <section>
      <h3 className="settings-caption">{t('slots.title')}</h3>
      {failed && (
        <p role="alert">
          {t('slots.failed')} <button onClick={() => void update()}>{t('slots.refresh')}</button>
        </p>
      )}
      {s && (
        <>
          <div className="settings-row">
            <span>{t('slots.limit')}</span>
            <Select
              aria-label={t('slots.limit')}
              disabled={busy}
              value={String(s.configured)}
              onChange={(v) => void update({ op: 'configure', limit: v === 'auto' ? v : Number(v) })}
              options={[
                { value: 'auto', label: t('slots.auto') },
                ...Array.from({ length: 65 }, (_, i) => ({ value: String(i), label: String(i) })),
              ]}
            />
          </div>
          <p>
            {t('slots.summary', {
              used: s.running.length,
              limit: s.limit,
              queued: s.queue.length,
              waiting: s.waiting.length,
            })}
          </p>
          <small>{t(`slots.${s.pressure}`)}</small>
          <ol>
            {s.queue.map((r) => (
              <li key={r.id}>
                {t(r.urgent ? 'slots.urgent' : r.direct ? 'slots.direct' : 'slots.bot')} · {r.sessionId.slice(0, 8)} ·{' '}
                {t('slots.elapsed', { n: Math.max(0, Math.floor((s.readAt - r.since) / 1000)) })}
                {r.direct && !r.urgent && (
                  <button disabled={busy} onClick={() => void update({ op: 'urgent', id: r.id })}>
                    {t('slots.mark')}
                  </button>
                )}
                <button disabled={busy} onClick={() => void update({ op: 'cancel', id: r.id })}>
                  {t('slots.cancel')}
                </button>
              </li>
            ))}
          </ol>
          {s.waiting.map((r) => (
            <p key={r.id}>
              {r.sessionId.slice(0, 8)} · {r.reason && t(`slots.${r.reason}`)}
            </p>
          ))}
          <p>{t('slots.resources', { build: usage(s.resources.build), device: usage(s.resources.device) })}</p>
          {!!s.review.length && <p>{t('slots.review', { n: s.review.length })}</p>}
          <p>{t('slots.external', { n: s.external.length })}</p>
          {['codex', 'claude', 'antigravity'].map((agent) => (
            <label className="settings-row" key={agent}>
              {t('slots.hook', { agent })}
              <input
                type="checkbox"
                disabled={busy}
                checked={s.externalAgents.includes(agent)}
                onChange={(e) => void update({ op: 'external', agent, enabled: e.target.checked })}
              />
            </label>
          ))}
        </>
      )}
    </section>
  )
}

function usage(value: SlotStatus['resources']['build']) {
  return value ? value.used + '/' + value.limit : '—'
}
