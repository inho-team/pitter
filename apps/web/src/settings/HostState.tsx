import type { HostSummary } from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'

/** A dot and a word for whether Pitter reaches the computer. */
export function HostState({ host }: { host: HostSummary }) {
  const { t } = useI18n()
  const ok = host.state === 'connected'
  const key = ok
    ? host.isLocal
      ? 'settings.running'
      : 'usage.connected'
    : host.state === 'connecting'
      ? 'settings.hostConnecting'
      : 'settings.hostOffline'
  return (
    <span className="device-state" data-ok={ok || undefined}>
      {t(key)}
    </span>
  )
}
