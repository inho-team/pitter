import { AppPolicies } from './AppPolicies.js'
import type { HostComputer as Status, HostSummary } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import { isDeclined } from '../admin/unlock.js'
import type { PitterClient } from '../api/client.js'
import { useI18n, serverText } from '../i18n/index.js'
import { InfoTip } from '../theme/InfoTip.js'

type ComputerApi = Pick<PitterClient['computer'], 'status' | 'enable' | 'disable' | 'policy' | 'policies'>
const supportsPolicies = (host: HostSummary, api: ComputerApi) => host.isLocal && !!api.policy && !!api.policies

const note = { fontSize: 12, color: 'var(--muted)', lineHeight: 1.5 } as const

export function HostComputer({
  compact,
  host,
  local,
  api,
}: {
  compact?: boolean
  host: HostSummary
  local: boolean
  api: ComputerApi
}) {
  const { t } = useI18n()
  const canEnable = local && host.isLocal
  const [status, setStatus] = useState<Status>()
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string>()

  useEffect(() => {
    let live = true

    api
      .status(host.id)
      .then(
        (s) => live && setStatus(s),
        (e: unknown) => live && !isDeclined(e) && setError(t('hostComputer.failed')),
      )
      .finally(() => {
        if (live) setBusy(false)
      })
    return () => {
      live = false
    }
  }, [api, host.id, t])

  // Only its own Pitter window can turn it on, so elsewhere it is a state and not a switch.
  const fixedOff = !!status && !status.on && !canEnable

  const toggle = async (on: boolean) => {
    setBusy(true)
    setError(undefined)
    try {
      if (!status) setStatus(await api.status(host.id))
      else if (!on) {
        await api.disable(host.id)
        setStatus({ on: false })
      } else if (canEnable) setStatus(await api.enable(host.id))
    } catch (e) {
      if (!isDeclined(e)) setError(t('hostComputer.failed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="device-line">
        <span className="device-label">
          {t('hostComputer.name')}
          <InfoTip text={t('hostComputer.meaning')} />
        </span>
        {fixedOff ? (
          <span className="device-value">{t('screenSwitch.off')}</span>
        ) : (
          <input
            type="checkbox"
            role={compact ? 'switch' : undefined}
            aria-label={t('hostComputer.allow')}
            checked={status?.on ?? false}
            disabled={busy}
            onChange={(e) => void toggle(e.target.checked)}
          />
        )}
      </div>
      {fixedOff && <span style={note}>{t('hostComputer.localOnly')}</span>}
      {supportsPolicies(host, api) && <AppPolicies key={host.id} host={host.id} api={api} />}
      {status?.on && <ControlWarnings status={status} />}
      {error && (
        <span role="alert" style={{ ...note, color: 'var(--redtext)' }}>
          {error}
        </span>
      )}
    </div>
  )
}

function ControlWarnings({ status }: { status: Status }) {
  const { t } = useI18n()
  return (
    <>
      {status.missing?.length ? (
        <span style={{ ...note, color: 'var(--redtext)' }}>
          {t('hostComputer.missing', {
            what: status.missing.map((m) => t(`hostComputer.${m}`)).join(', '),
          })}
        </span>
      ) : null}
      {status.error && <span style={{ ...note, color: 'var(--redtext)' }}>{serverText(status.error)}</span>}
    </>
  )
}
