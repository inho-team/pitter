import { ActionButton } from '../theme/ActionButton.js'
import { errorMessage } from '../api/api-failure.js'
import type { HostSummary } from '@pitter/protocol'
import { useId, useState, type ReactNode } from 'react'
import { isDeclined } from '../admin/unlock.js'
import { ApiFailure, type PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { DotsIcon } from '../theme/icons.js'
import { DaemonInstall } from './DaemonInstall.js'

const REASONS = {
  daemon_bad_code: 'daemonLink.badCode',
  daemon_not_tailnet: 'daemonLink.notTailnet',
  daemon_refused: 'daemonLink.refused',
  daemon_unreachable: 'daemonLink.unreachable',
  daemon_update_failed: 'daemonLink.updateFailed',
  daemon_update_reverted: 'daemonLink.updateReverted',
  daemon_update_timeout: 'daemonLink.updateTimeout',
  daemon_update_older: 'daemonLink.updateOlder',
} as const

const note = { fontSize: 12, color: 'var(--muted)', lineHeight: 1.5 } as const

function daemonStatus(daemon: HostSummary['daemon'], updating: boolean, t: ReturnType<typeof useI18n>['t']) {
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

function ConnectionButtons({
  daemon,
  updating,
  go,
}: {
  daemon: HostSummary['daemon']
  updating: boolean
  go: (next: 'code' | 'confirm') => void
}) {
  const { t } = useI18n()
  return (
    <>
      {(!daemon || daemon.reason === 'unauthorized') && (
        <ActionButton size="small" onClick={() => go('code')}>
          {t('daemonLink.start')}
        </ActionButton>
      )}
      {daemon && !updating && (
        <ActionButton size="small" onClick={() => go('confirm')}>
          {t('daemonLink.unlink')}
        </ActionButton>
      )}
    </>
  )
}

function DaemonActions({
  daemon,
  step,
  busy,
  go,
  update,
  row,
}: {
  row?: DeviceRow | undefined
  daemon: HostSummary['daemon']
  step: 'idle' | 'code' | 'confirm'
  busy: boolean
  go: (next: 'code' | 'confirm') => void
  update: () => void
}) {
  const { t } = useI18n()
  // Shown as in progress right after the press, even before the server sends the state.
  const updating = daemon?.update === 'updating' || (busy && step === 'idle')
  const state = daemonStatus(daemon, updating, t)
  const available = !updating && daemon?.update === 'available'
  const idle = step === 'idle'
  const connected = daemon?.state === 'connected'
  const status = state && <span style={{ ...note, color: connected ? 'var(--green)' : 'var(--muted)' }}>{state}</span>
  const updateButton = idle && available && (
    <ActionButton size="small" onClick={update}>
      {t('daemonLink.update')}
    </ActionButton>
  )
  const connection = idle && <ConnectionButtons {...{ daemon, updating, go }} />
  const hint = idle && updateHint(daemon, available, t)
  if (!row)
    return (
      <>
        <div className="device-line">
          {status}
          {updateButton}
          {connection}
        </div>
        {hint}
      </>
    )
  return (
    <DeviceLine
      row={row}
      plain={connected && !updating}
      updateReady={!updating && ['available', 'manual', 'app_older'].includes(daemon?.update ?? '')}
      {...{ status, connection, updateButton, hint }}
    />
  )
}

/** Puts the connection on the device's own heading row and folds everything else under its More button. */
type DeviceRow = { name: string; heading: ReactNode; more: ReactNode }

function DeviceLine(p: {
  row: DeviceRow
  /** The heading already says that the device is connected, so the line repeats only what needs attention. */
  plain: boolean
  updateReady: boolean
  status: ReactNode
  connection: ReactNode
  updateButton: ReactNode
  hint: ReactNode
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const panel = useId()
  const label = `${t('settings.deviceMore')} · ${p.row.name}`
  return (
    <>
      <div className="device-line">
        {p.row.heading}
        {p.updateReady && <span style={{ ...note, color: 'var(--text)' }}>{t('daemonLink.updateReady')}</span>}
        <span className="device-actions">
          {p.connection}
          <button
            type="button"
            className="ui-btn small device-more"
            aria-expanded={open}
            aria-controls={panel}
            aria-label={label}
            title={label}
            onClick={() => setOpen(!open)}
          >
            <DotsIcon size={16} />
          </button>
        </span>
      </div>
      {!p.plain && p.status}
      <div id={panel} hidden={!open} className="device-panel">
        {p.plain && p.status}
        {p.updateButton && <div className="device-line">{p.updateButton}</div>}
        {p.hint}
        {p.row.more}
      </div>
    </>
  )
}

/** A device row in settings: attaches and detaches that device's Pitter daemon. */
export function DaemonLink({
  host,
  api,
  row,
}: {
  row?: DeviceRow
  host: HostSummary
  api: Pick<PitterClient['daemon'], 'link' | 'unlink' | 'update'>
}) {
  const { t } = useI18n()
  const [step, setStep] = useState<'idle' | 'code' | 'confirm'>('idle')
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
  const go = (next: typeof step) => {
    setStep(next)
    setCode('')
    setError(undefined)
  }

  const { daemon } = host
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <DaemonActions {...{ daemon, step, busy, go, row }} update={() => void run(() => api.update(host.id))} />
      {step === 'code' && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void run(() => api.link(host.id, code.trim()))
          }}
          style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
        >
          <span style={note}>{t('daemonLink.help')}</span>
          <div style={{ display: 'flex', gap: 8 }}>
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
              style={{ flex: 1 }}
            />
            <ActionButton type="submit" size="small" disabled={busy || !code.trim()}>
              {t('daemonLink.link')}
            </ActionButton>
            <ActionButton type="button" size="small" disabled={busy} onClick={() => go('idle')}>
              {t('add.cancel')}
            </ActionButton>
          </div>
        </form>
      )}
      {step === 'confirm' && (
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <span style={note}>
            {host.isLocal
              ? t(daemon?.terminals === false ? 'daemonLink.confirmScreen' : 'daemonLink.confirm')
              : t('daemonLink.disconnectComputer', { name: host.name })}
          </span>
          <ActionButton size="small" disabled={busy} onClick={() => void run(() => api.unlink(host.id))}>
            {t('daemonLink.confirmYes')}
          </ActionButton>
          <ActionButton size="small" disabled={busy} onClick={() => go('idle')}>
            {t('add.cancel')}
          </ActionButton>
        </div>
      )}
      {error && (
        <span role="alert" style={{ ...note, color: 'var(--redtext)' }}>
          {error}
        </span>
      )}
    </div>
  )
}

function updateHint(daemon: HostSummary['daemon'], available: boolean, t: ReturnType<typeof useI18n>['t']) {
  return (
    <>
      {available && (
        <span style={note}>
          {t(daemon?.terminals === false ? 'daemonLink.updateHelpScreen' : 'daemonLink.updateHelp')}
        </span>
      )}
      {daemon?.update === 'manual' && <DaemonInstall installer={daemon.installer} />}
      {daemon?.update === 'app_older' && <span style={note}>{t('daemonLink.appOlder')}</span>}
    </>
  )
}

export function AddComputer({ api }: { api: Pick<PitterClient['daemon'], 'register'> }) {
  const { t } = useI18n()
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  function close() {
    setAdding(false)
    setName('')
    setCode('')
    setError(undefined)
  }
  const ready = !busy && !!name.trim() && !!code.trim()
  async function register() {
    if (!ready) return
    setBusy(true)
    setError(undefined)
    try {
      await api.register(name.trim(), code.trim())
      close()
    } catch (e) {
      const key = e instanceof ApiFailure ? REASONS[e.error.code as keyof typeof REASONS] : undefined
      if (!isDeclined(e)) setError(t(key ?? 'daemonLink.failed'))
    } finally {
      setCode('')
      setBusy(false)
    }
  }
  if (!adding)
    return (
      <ActionButton size="small" onClick={() => setAdding(true)}>
        {t('daemonLink.add')}
      </ActionButton>
    )
  return (
    <form
      aria-label={t('daemonLink.add')}
      onSubmit={(e) => {
        e.preventDefault()
        void register()
      }}
      style={{ display: 'grid', width: '100%', minWidth: 0, gap: 8 }}
    >
      <input
        autoFocus
        className="ui-input small"
        aria-label={t('daemonLink.name')}
        placeholder={t('daemonLink.name')}
        value={name}
        onChange={(e) => setName(e.target.value)}
        disabled={busy}
        autoComplete="off"
        maxLength={64}
        style={{ minWidth: 0 }}
      />
      <span style={note}>{t('daemonLink.help')}</span>
      <input
        className="ui-input small mono"
        aria-label={t('daemonLink.code')}
        placeholder={t('daemonLink.code')}
        autoComplete="off"
        data-private-input=""
        spellCheck={false}
        value={code}
        disabled={busy}
        onChange={(e) => setCode(e.target.value)}
        maxLength={4096}
        style={{ minWidth: 0 }}
      />
      {error && (
        <span role="alert" style={{ ...note, color: 'var(--redtext)' }}>
          {error}
        </span>
      )}
      <div style={{ display: 'flex', gap: 8 }}>
        <ActionButton size="small" type="submit" disabled={!ready}>
          {t('daemonLink.register')}
        </ActionButton>
        <ActionButton size="small" type="button" disabled={busy} onClick={close}>
          {t('add.cancel')}
        </ActionButton>
      </div>
    </form>
  )
}
