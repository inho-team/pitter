import { formatDateTime } from '@pitter/protocol'
import { useState } from 'react'
import type { ComputerPolicy, ComputerPolicies, ComputerPolicyChange } from '@pitter/protocol'
import type { PitterClient } from '../api/client.js'
import { Select } from '../theme/pick.js'
import { useI18n } from '../i18n/index.js'
import { errorMessage } from '../api/api-failure.js'
import { isDeclined } from '../admin/unlock.js'

const modes = ['exec-ask', 'read', 'exec-allow', 'deny'] as const
const row = { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } as const
const field = {
  border: '1px solid var(--ui-line)',
  padding: '6px 8px',
  borderRadius: 8,
  color: 'var(--text)',
  background: 'var(--bg)',
  minWidth: 0,
}
export function AppPolicies({
  host,
  api,
}: {
  host: string
  api: Pick<PitterClient['computer'], 'policies' | 'policy'>
}) {
  const { t, lang } = useI18n()
  const [data, setData] = useState<ComputerPolicies>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [appId, setApp] = useState('')
  const [mode, setMode] = useState<ComputerPolicy['mode']>('exec-ask')
  const [minutes, setMinutes] = useState('30')
  const [title, setTitle] = useState('')
  const load = async (change?: ComputerPolicyChange) => {
    setBusy(true)
    setError(undefined)
    try {
      if (change) await api.policy!(host, change)
      setData(await api.policies!(host))
      if (change) {
        setApp('')
        setTitle('')
        setMode('exec-ask')
      }
    } catch (e) {
      if (!isDeclined(e)) setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  const save = () =>
    load(
      mode === 'exec-allow'
        ? { appId, mode, minutes: Number(minutes) }
        : mode === 'deny' && title.trim()
          ? { appId, mode, title }
          : { appId, mode },
    )
  const apps = data?.apps ?? []
  return (
    <details
      style={{ fontSize: 12, lineHeight: 1.5 }}
      onToggle={(e) => {
        if (e.currentTarget.open) void load()
      }}
    >
      <summary>{t('policy.title')}</summary>
      <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
        {data?.rules.map((r) => (
          <div key={r.appId} style={row}>
            <button
              disabled={busy}
              style={{ flex: 1, overflowWrap: 'anywhere', textAlign: 'left' }}
              onClick={() => {
                setApp(r.appId)
                setMode(r.mode)
                setTitle(r.title ?? '')
              }}
            >
              {apps.find((a) => a.id.toLowerCase() === r.appId)?.name} {r.appId} · {t(`policy.${r.mode}`)}{' '}
              {r.until ? formatDateTime(new Date(r.until).getTime(), lang) : r.title}
            </button>
            <button style={field} disabled={busy} onClick={() => void load({ appId: r.appId, mode: 'remove' })}>
              {t('policy.remove')}
            </button>
          </div>
        ))}
        {apps.length > 0 && (
          <Select
            label={t('policy.running')}
            value={appId}
            onChange={setApp}
            options={apps.map((a) => ({ value: a.id, label: a.name, sub: a.id }))}
          />
        )}
        <input
          style={field}
          aria-label={t('policy.id')}
          placeholder={t('policy.id')}
          value={appId}
          onChange={(e) => setApp(e.target.value)}
        />
        <Select<ComputerPolicy['mode']>
          label={t('policy.access')}
          value={mode}
          onChange={setMode}
          options={modes.map((value) => ({ value, label: t(`policy.${value}`) }))}
        />
        {mode === 'exec-allow' && (
          <Select
            label={t('policy.duration')}
            value={minutes}
            onChange={setMinutes}
            options={(['30', '60', '1440'] as const).map((value) => ({ value, label: t(`policy.${value}`) }))}
          />
        )}
        {mode === 'deny' && (
          <>
            <span>{t('policy.hint')}</span>
            <input
              style={field}
              aria-label={t('policy.pattern')}
              placeholder={t('policy.pattern')}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </>
        )}
        <button style={field} disabled={busy || !appId.trim()} onClick={() => void save()}>
          {t('policy.save')}
        </button>
        {error && <span role="alert">{error}</span>}
      </div>
    </details>
  )
}
