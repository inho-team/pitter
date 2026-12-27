import { DELEGATION_MAX, type DelegationStatus } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import type { PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'

import type { PaneModel } from './use-agent-pane.js'
export function DelegationPanel({ data }: { data: PaneModel }) {
  const { sessionId, hostId, active, offline, ended, tab, store } = data
  return sessionId && active && !offline && !ended && !tab.assistant ? (
    <Controls key={JSON.stringify([hostId, sessionId])} store={store} hostId={hostId} sessionId={sessionId} />
  ) : null
}

function Controls({ store, hostId, sessionId }: { store: PitterStore; hostId: string; sessionId: string }) {
  const { t } = useI18n()
  const request = store.client.tickets.delegation
  const [status, setStatus] = useState<DelegationStatus>()
  const [expanded, expand] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, fail] = useState(false)
  const automatic = !!status?.setting
  useEffect(() => {
    if (!request || busy) return
    let live = true
    async function read() {
      try {
        const value = await request!(hostId, sessionId, undefined, !expanded)
        if (live) setStatus(value)
      } catch {
        if (live && expanded) fail(true)
      }
    }
    void read()
    const timer = automatic ? setInterval(() => void read(), 5000) : undefined
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [request, hostId, sessionId, expanded, busy, automatic])
  if (!request) return null
  const setting = status?.setting
  return (
    <details
      style={{ padding: '4px 12px', fontSize: 13 }}
      onToggle={(e) => {
        expand(e.currentTarget.open)
        fail(false)
      }}
    >
      <summary>
        {status && setting ? t('delegation.count', { open: status.open, max: setting.max }) : t('delegation.title')}
      </summary>
      {failed && <div role="alert">{t('delegation.failed')}</div>}
      {expanded && status && (
        <form
          key={JSON.stringify(setting)}
          onSubmit={(e) => {
            e.preventDefault()
            const data = new FormData(e.currentTarget)
            setBusy(true)
            fail(false)
            void request(
              hostId,
              sessionId,
              data.has('enabled') ? { max: Number(data.get('max')), depth: data.has('nested') ? 2 : 1 } : null,
            )
              .then(setStatus, () => fail(true))
              .finally(() => setBusy(false))
          }}
        >
          <fieldset
            disabled={busy}
            style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, border: 0 }}
          >
            <label>
              <input name="enabled" type="checkbox" defaultChecked={!!setting} />
              {t('delegation.enable')}
            </label>
            <label>
              {t('delegation.max')}{' '}
              <input name="max" type="number" required min={1} max={DELEGATION_MAX} defaultValue={setting?.max ?? 6} />
            </label>
            <label>
              <input name="nested" type="checkbox" defaultChecked={setting?.depth === 2} />
              {t('delegation.nested')}
            </label>
            <button type="submit">{t('delegation.save')}</button>
          </fieldset>
        </form>
      )}
      {status && setting && status.open >= setting.max && <div>{t('delegation.full')}</div>}
    </details>
  )
}
