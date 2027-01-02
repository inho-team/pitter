import { ActionButton } from '../theme/ActionButton.js'
import { ComputerPause } from '../computer/ChatComputer.js'
import type { PitterStore } from '../api/store.js'
import type { HostSummary } from '@pitter/protocol'
import { useState } from 'react'
import { UnlockButton } from '../admin/AdminGate.js'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { CliDevice } from './CliDevice.js'
import { AddComputer, DaemonLink } from './DaemonLink.js'
import { HostComputer } from './HostComputer.js'
import { ScreenSwitch } from './ScreenSwitch.js'

type Props = {
  compact?: boolean
  store?: PitterStore
  hosts: HostSummary[]
  /** The Mac window. On phones and tablets, the management buttons appear only after unlocking. */
  local: boolean
  client: Pick<PitterClient, 'daemon' | 'cliDevices' | 'unlock' | 'computer'>
  /** Goes to the phone access screen. Not given on phones, where settings has a separate row. */
  onPairing?(): void
  onConnectRemote(): void
}

const card = {
  borderRadius: 12,
  border: '1px solid var(--line)',
  background: 'var(--surface)',
} as const

/** The device list and its management. Connection state is shown regardless of the lock. Shared by the settings dialog and the phone screen. */
export function DaemonsPanel({ compact, store, hosts, local, client, onPairing, onConnectRemote }: Props) {
  const { t } = useI18n()
  const [open, setOpen] = useState(() => local || !!client.unlock.gate.token())
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {store && open && (
        <div style={card}>
          <ComputerPause store={store} />
        </div>
      )}
      {open && <p className={compact ? 'mobile-shared-hint' : 'ui-hint'}>{t('hostComputer.meaning')}</p>}
      {hosts.map((h) => {
        const heading = <HostHeading host={h} compact={!!compact} />
        const link = open && <DaemonLink host={h} api={client.daemon} />
        const controls = (
          <>
            <ScreenSwitch host={h} {...(open ? { api: client.daemon } : {})} />
            {open && !h.isLocal && <CliDevice local={local} host={h} api={client.cliDevices} />}
            {open && <HostComputer compact={!!compact} local={local} host={h} api={client.computer} />}
          </>
        )
        return (
          <div
            key={h.id}
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              padding: open && compact ? '4px 16px' : '14px 16px',
              ...card,
            }}
          >
            {open && compact ? (
              <details className="phone-actions" name="device-actions">
                <summary>{heading}</summary>
                {link}
                {controls}
              </details>
            ) : (
              <>
                {heading}
                {link}
                {open ? (
                  <details className="ui-more device-more">
                    <summary>{t('settings.deviceMore')}</summary>
                    {controls}
                  </details>
                ) : (
                  controls
                )}
              </>
            )}
          </div>
        )
      })}
      {open ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 8 }}>
          <AddComputer api={client.daemon} />
          {local && (
            <ActionButton onClick={onConnectRemote} size="small">
              {t('settings.connectRemote')}
            </ActionButton>
          )}
          {onPairing && (
            <ActionButton onClick={onPairing} size="small">
              {t('settings.pairingQr')}
            </ActionButton>
          )}
        </div>
      ) : (
        <div>
          <UnlockButton unlock={client.unlock} onOpen={() => setOpen(true)} />
        </div>
      )}
    </div>
  )
}

function HostHeading({ host: h, compact }: { host: HostSummary; compact: boolean }) {
  const { t } = useI18n()
  const ok = h.state === 'connected'
  const state = ok
    ? h.isLocal
      ? t('settings.running')
      : h.latencyMs !== undefined
        ? t('settings.hostConnected', { ms: h.latencyMs })
        : t('usage.connected')
    : h.state === 'connecting'
      ? t('settings.hostConnecting')
      : t('settings.hostOffline')
  return (
    <span style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 1, minWidth: 0 }}>
      <span style={{ fontSize: compact ? 15 : 18, fontWeight: 600, minWidth: 0, overflowWrap: 'anywhere' }}>
        {h.isLocal && !compact ? `${t('settings.thisComputer')} · ${h.name}` : h.name}
      </span>
      <span
        style={{
          marginLeft: 'auto',
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          fontSize: 12,
          color: ok ? 'var(--green)' : 'var(--muted)',
        }}
      >
        <span style={{ width: 6, height: 6, borderRadius: 3, background: ok ? 'var(--green)' : 'var(--muted2)' }} />
        {ok && compact ? t('usage.connected') : state}
      </span>
    </span>
  )
}
