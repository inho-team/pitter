import { ComputerPause } from '../computer/ChatComputer.js'
import type { PitterStore } from '../api/store.js'
import type { HostSummary } from '@pitter/protocol'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { UnlockButton } from '../admin/AdminGate.js'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { ChevronLeft, PlusIcon } from '../theme/icons.js'
import { MoreActions } from '../theme/MoreActions.js'
import { AddComputer } from './AddComputer.js'
import { CliDevice } from './CliDevice.js'
import { daemonStatus, DeviceDialog } from './DeviceDialog.js'
import { HostComputer } from './HostComputer.js'
import { HostState } from './HostState.js'
import { ScreenSwitch } from './ScreenSwitch.js'
import './devices.css'

type Props = {
  compact?: boolean
  store?: PitterStore
  hosts: HostSummary[]
  /** The Mac window. On phones and tablets, the management buttons appear only after unlocking. */
  local: boolean
  client: Pick<PitterClient, 'daemon' | 'cliDevices' | 'unlock' | 'computer'>
  /** The place in the screen's header for the add button. */
  headerSlot?: HTMLElement | null
  /** Goes to the phone access screen. Not given on phones, where settings has a separate row. */
  onPairing?(): void
  onConnectRemote(): void
}

/** The device list and its management. Connection state is shown regardless of the lock. Shared by the settings dialog and the phone screen. */
export function DaemonsPanel(props: Props) {
  const { compact, store, hosts, local, client } = props
  const { t } = useI18n()
  const [open, setOpen] = useState(() => local || !!client.unlock.gate.token())
  const [shown, setShown] = useState<string>()
  // Gone from the list once it is disconnected, which also closes its dialog.
  const device = hosts.find((h) => h.id === shown)
  if (!open)
    return (
      <div className="device-page">
        <ul className="device-list">
          {hosts.map((h) => (
            <li key={h.id} className="device-row locked">
              <DeviceName host={h} compact={!!compact} />
              <ScreenSwitch host={h} />
            </li>
          ))}
        </ul>
        <div>
          <UnlockButton unlock={client.unlock} onOpen={() => setOpen(true)} />
        </div>
      </div>
    )
  return (
    <div className="device-page">
      <AddDevice {...props} />
      {store && (
        <div className="device-list">
          <ComputerPause store={store} />
        </div>
      )}
      <UpdateBanner hosts={hosts} onOpen={setShown} />
      <ul className="device-list">
        {hosts.map((h) => (
          <li key={h.id}>
            <button type="button" className="device-row" aria-haspopup="dialog" onClick={() => setShown(h.id)}>
              <DeviceName host={h} compact={!!compact} />
              <ChevronLeft size={16} />
            </button>
          </li>
        ))}
      </ul>
      <p className="device-hint">{t('settings.deviceHint')}</p>
      {device && (
        <DeviceDialog key={device.id} host={device} api={client.daemon} onClose={() => setShown(undefined)}>
          <ScreenSwitch compact={!!compact} host={device} api={client.daemon} />
          {!device.isLocal && <CliDevice local={local} host={device} api={client.cliDevices} />}
          <HostComputer compact={!!compact} local={local} host={device} api={client.computer} />
        </DeviceDialog>
      )}
    </div>
  )
}

/** Shown only while a background app can be updated from here. Opens the first of them. */
function UpdateBanner({ hosts, onOpen }: { hosts: HostSummary[]; onOpen(id: string): void }) {
  const { t } = useI18n()
  const ready = hosts.filter((h) => h.daemon?.update === 'available')
  const first = ready[0]
  if (!first) return null
  return (
    <button type="button" className="device-banner" aria-haspopup="dialog" onClick={() => onOpen(first.id)}>
      <span>
        {ready.length > 1
          ? t('daemonLink.updateBannerMore', { name: first.name, n: ready.length - 1 })
          : t('daemonLink.updateBanner', { name: first.name })}
      </span>
      <ChevronLeft size={16} />
    </button>
  )
}

function DeviceName({ host, compact }: { host: HostSummary; compact: boolean }) {
  const { t } = useI18n()
  const { daemon } = host
  const trouble = daemon && (daemon.state !== 'connected' || daemon.update === 'updating')
  const outdated = daemon?.update === 'manual' || daemon?.update === 'app_older'
  return (
    <>
      <span className="device-name">
        <b>{host.isLocal && !compact ? `${t('settings.thisComputer')} · ${host.name}` : host.name}</b>
        {trouble ? (
          <small>{daemonStatus(daemon, daemon.update === 'updating', t)}</small>
        ) : (
          outdated && <small>{t('daemonLink.updateReady')}</small>
        )}
      </span>
      <HostState host={host} />
    </>
  )
}

/** One + button in the header instead of a row of buttons under the list. */
function AddDevice({ client, local, headerSlot, onPairing, onConnectRemote }: Props) {
  const { t } = useI18n()
  const [adding, setAdding] = useState(false)
  const items = [
    { label: t('daemonLink.add'), run: () => setAdding(true) },
    ...(local ? [{ label: t('settings.connectRemote'), run: onConnectRemote }] : []),
    ...(onPairing ? [{ label: t('settings.pairingQr'), run: onPairing }] : []),
  ]
  const only = items.length === 1 ? items[0] : undefined
  const button = only ? (
    <button type="button" className="ui-btn device-add" aria-label={only.label} title={only.label} onClick={only.run}>
      <PlusIcon size={18} />
    </button>
  ) : (
    <MoreActions items={items} label={t('settings.addDevice')} icon={<PlusIcon size={18} />} below />
  )
  return (
    <>
      {headerSlot ? createPortal(button, headerSlot) : <div className="device-toolbar">{button}</div>}
      {adding && <AddComputer api={client.daemon} onClose={() => setAdding(false)} />}
    </>
  )
}
