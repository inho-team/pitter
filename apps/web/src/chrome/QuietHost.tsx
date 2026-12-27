import { useNow } from '../settings/useNow.js'
import type { HostSummary } from '@pitter/protocol'
import { useI18n, serverText } from '../i18n/index.js'
import { agoText } from '../settings/usage-text.js'

export function QuietHost({ host }: { host: HostSummary }) {
  const now = useNow(30_000)
  const { t } = useI18n()
  return (
    <span style={{ color: 'var(--muted)', marginLeft: 'auto', fontSize: 11 }} title={serverText(host.reason) ?? ''}>
      {host.lastConnectedAt === undefined
        ? t('host.offline')
        : t('host.lastConnected', { when: agoText(t, now - host.lastConnectedAt) })}
    </span>
  )
}
