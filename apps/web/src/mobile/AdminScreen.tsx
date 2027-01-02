import { layers } from '../theme/layers.js'
import type { HostSummary } from '@pitter/protocol'
import { useState } from 'react'
import { AdminGate } from '../admin/AdminGate.js'
import type { PitterStore } from '../api/store.js'
import { RemoteDialog } from '../chrome/RemoteDialog.js'
import { RemotePanel } from '../chrome/RemotePanel.js'
import { useI18n } from '../i18n/index.js'
import { DaemonsPanel } from '../settings/DaemonsPanel.js'
import { BackIcon } from '../theme/icons.js'
import { IconButton } from './parts.js'

export type AdminKind = 'hosts' | 'remote'

type Props = {
  store: PitterStore
  hosts: HostSummary[]
  kind: AdminKind
  /** true for a narrowed Mac window. Used without the lock, and also shows the section for setting the PIN. */
  local: boolean
  onBack(): void
}

/** Opens the desktop's device management and phone access full screen on the phone. The features are not built twice. */
export function AdminScreen({ store, hosts, kind, local, onBack }: Props) {
  const { t } = useI18n()
  const [adding, setAdding] = useState(false)
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null)
  const { client } = store
  return (
    <div
      data-touch
      data-admin
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: layers.overlay,
        background: 'var(--bg)',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '12px 8px 8px' }}>
        <IconButton label={t('mobile.back')} onClick={onBack}>
          <BackIcon size={20} />
        </IconButton>
        <h1 style={{ margin: 0, fontSize: 22, fontWeight: 600 }}>{t(`mobile.admin.${kind}`)}</h1>
        <div ref={setHeaderSlot} className="device-header-slot" />
      </div>
      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          padding: '12px 16px calc(24px + env(safe-area-inset-bottom))',
          borderTop: '1px solid var(--line)',
        }}
      >
        {kind === 'hosts' ? (
          <DaemonsPanel
            compact={!local}
            headerSlot={headerSlot}
            store={store}
            hosts={hosts}
            local={local}
            client={client}
            onConnectRemote={() => setAdding(true)}
          />
        ) : (
          <AdminGate
            unlock={client.unlock}
            local={local}
            intro={
              <>
                <h2>{t('remote.lockedTitle')}</h2>
                <p>{t('remote.lockedBody')}</p>
              </>
            }
          >
            <RemotePanel client={client} local={local} compact />
          </AdminGate>
        )}
      </div>
      {adding && local && <RemoteDialog computersFirst local client={client} onClose={() => setAdding(false)} />}
    </div>
  )
}
