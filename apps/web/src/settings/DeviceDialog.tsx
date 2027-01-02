import { errorMessage } from '../api/api-failure.js'
import type { HostSummary } from '@pitter/protocol'
import { useState, type ReactNode } from 'react'
import { isDeclined } from '../admin/unlock.js'
import { ApiFailure, type PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { ActionButton } from '../theme/ActionButton.js'
import { DialogFrame } from '../theme/DialogFrame.js'
import { layers } from '../theme/layers.js'
import { DAEMON_REASONS as REASONS } from './daemon-reasons.js'
import { DaemonInstall } from './DaemonInstall.js'
import { HostState } from './HostState.js'
import './devices.css'

type Translate = ReturnType<typeof useI18n>['t']
type DaemonApi = Pick<PitterClient['daemon'], 'link' | 'unlink' | 'update'>
type Step = 'idle' | 'code' | 'confirm'

export function daemonStatus(daemon: HostSummary['daemon'], updating: boolean, t: Translate) {
  return !daemon
    ? undefined
    : updating
      ? t('daemonLink.updating')
      : daemon.state === 'connected'
        ? t(daemon.terminals === false ? 'daemonLink.connectedScreen' : 'daemonLink.connected')
        : daemon.state === 'connecting'
          ? t('daemonLink.connecting')
          : t(daemon.reason === 'unauthorized' ? 'daemonLink.revoked' : 'daemonLink.offline')
}

function useDaemonLink() {
  const { t } = useI18n()
  const [step, setStep] = useState<Step>('idle')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    setError(undefined)
    try {
      await work()
      setStep('idle')
    } catch (e) {
      const key = e instanceof ApiFailure ? REASONS[e.error.code as keyof typeof REASONS] : undefined
      if (!isDeclined(e)) setError(key ? t(key) : errorMessage(e))
    } finally {
      // The code is single-use. Not left on screen even after a failure.
      setCode('')
      setBusy(false)
    }
  }
  const go = (next: Step) => {
    setStep(next)
    setCode('')
    setError(undefined)
  }
  return { step, code, setCode, busy, error, run, go }
}
type Link = ReturnType<typeof useDaemonLink>

/** Everything about one device: what needs doing first, its tools, and disconnecting at the end. A sheet on phones. */
export function DeviceDialog({
  host,
  api,
  onClose,
  children,
}: {
  host: HostSummary
  api: DaemonApi
  onClose(): void
  /** One element per tool. */
  children?: ReactNode
}) {
  const { t } = useI18n()
  const link = useDaemonLink()
  const { step, busy, error } = link
  const { daemon } = host
  // Shown as in progress right after the press, even before the server sends the state.
  const updating = daemon?.update === 'updating' || (busy && step === 'idle')
  const status = daemonStatus(daemon, updating, t)
  return (
    <DialogFrame
      title={host.name}
      maxWidth={480}
      zIndex={layers.nested}
      onClose={onClose}
      head={
        <div className="device-head">
          <h2 className="ui-dialog-title">{host.name}</h2>
          {status && (
            <p>
              <span>{status}</span>
              {host.latencyMs !== undefined && <span>{` · ${host.latencyMs}ms`}</span>}
            </p>
          )}
          <HostState host={host} />
        </div>
      }
    >
      <div className="device-sheet">
        {error && (
          <p role="alert" className="device-error">
            {error}
          </p>
        )}
        {(!daemon || daemon.reason === 'unauthorized') && <ConnectBlock host={host} api={api} link={link} />}
        {step === 'idle' && !updating && (
          <UpdateBlock daemon={daemon} update={() => void link.run(() => api.update(host.id))} />
        )}
        {children && (
          <section aria-label={t('daemonLink.tools')}>
            <h3>{t('daemonLink.tools')}</h3>
            <div className="device-list device-tools">{children}</div>
          </section>
        )}
        {daemon && !updating && <Disconnect host={host} api={api} link={link} />}
      </div>
    </DialogFrame>
  )
}

function UpdateBlock({ daemon, update }: { daemon: HostSummary['daemon']; update(): void }) {
  const { t } = useI18n()
  if (daemon?.update === 'manual')
    return (
      <div className="device-block">
        <DaemonInstall installer={daemon.installer} />
      </div>
    )
  if (daemon?.update === 'app_older') return <p className="device-block">{t('daemonLink.appOlder')}</p>
  if (daemon?.update !== 'available') return null
  return (
    <div className="device-block">
      <div className="device-line">
        <b>{t('daemonLink.updateReady')}</b>
        <ActionButton size="small" onClick={update}>
          {t('daemonLink.update')}
        </ActionButton>
      </div>
      <p>{t(daemon.terminals === false ? 'daemonLink.updateHelpScreen' : 'daemonLink.updateHelp')}</p>
    </div>
  )
}

function ConnectBlock({ host, api, link }: { host: HostSummary; api: DaemonApi; link: Link }) {
  const { t } = useI18n()
  const { step, code, setCode, busy, run, go } = link
  if (step !== 'code')
    return (
      <div className="device-block">
        <ActionButton size="small" disabled={busy} onClick={() => go('code')}>
          {t('daemonLink.start')}
        </ActionButton>
      </div>
    )
  return (
    <form
      className="device-block"
      onSubmit={(e) => {
        e.preventDefault()
        void run(() => api.link(host.id, code.trim()))
      }}
    >
      <p>{t('daemonLink.help')}</p>
      <input
        className="ui-input small mono"
        aria-label={t('daemonLink.code')}
        placeholder="krill-daemon://"
        autoFocus
        autoComplete="off"
        spellCheck={false}
        data-private-input=""
        value={code}
        disabled={busy}
        onChange={(e) => setCode(e.target.value)}
      />
      <div className="device-buttons">
        <ActionButton type="submit" size="small" disabled={busy || !code.trim()}>
          {t('daemonLink.link')}
        </ActionButton>
        <ActionButton type="button" size="small" disabled={busy} onClick={() => go('idle')}>
          {t('add.cancel')}
        </ActionButton>
      </div>
    </form>
  )
}

function Disconnect({ host, api, link }: { host: HostSummary; api: DaemonApi; link: Link }) {
  const { t } = useI18n()
  const { step, busy, run, go } = link
  if (step !== 'confirm')
    return (
      <button type="button" className="ui-btn danger device-disconnect" disabled={busy} onClick={() => go('confirm')}>
        {t('daemonLink.unlink')}
      </button>
    )
  return (
    <div className="device-block">
      <p>
        {host.isLocal
          ? t(host.daemon?.terminals === false ? 'daemonLink.confirmScreen' : 'daemonLink.confirm')
          : t('daemonLink.disconnectComputer', { name: host.name })}
      </p>
      <div className="device-buttons">
        <button
          type="button"
          className="ui-btn small danger"
          disabled={busy}
          onClick={() => void run(() => api.unlink(host.id))}
        >
          {t('daemonLink.confirmYes')}
        </button>
        <ActionButton size="small" disabled={busy} onClick={() => go('idle')}>
          {t('add.cancel')}
        </ActionButton>
      </div>
    </div>
  )
}
