import { ActionButton } from '../theme/ActionButton.js'
import { errorMessage } from '../api/api-failure.js'
import { formatDateTime, type CliDevice as Device, type CliInstall, type HostSummary } from '@pitter/protocol'
import { useCallback, useEffect, useState } from 'react'
import { isDeclined, isLocked } from '../admin/unlock.js'
import { ApiFailure, type PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { ChevronLeft } from '../theme/icons.js'

const REASONS = {
  cli_tailscale_missing: 'cliDevice.tailscaleMissing',
  cli_tailscale_error: 'cliDevice.tailscaleError',
  cli_port_busy: 'cliDevice.portBusy',
  cli_no_bundle: 'cliDevice.noBundle',
} as const
/** How often to ask whether it was registered while the install command is shown. */
const POLL_MS = 2000

const note = { fontSize: 12, color: 'var(--muted)', lineHeight: 1.5 } as const
const row = { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 } as const

function CliLine(p: {
  installed: boolean
  open: boolean
  busy: boolean
  shown: boolean
  toggle(): void
  install(): Promise<void>
}) {
  const { t } = useI18n()
  if (p.installed)
    return (
      <button type="button" className="device-line" aria-expanded={p.open} onClick={p.toggle}>
        <span className="device-label">{t('cliDevice.name')}</span>
        <span className="device-value">{t('cliDevice.installed')}</span>
        <ChevronLeft size={16} />
      </button>
    )
  return (
    <div className="device-line">
      <span className="device-label">{t('cliDevice.name')}</span>
      {!p.shown && (
        <ActionButton
          size="small"
          aria-label={t('cliDevice.install')}
          disabled={p.busy}
          onClick={() => void p.install()}
        >
          {t('cliDevice.installShort')}
        </ActionButton>
      )}
    </div>
  )
}

/** A device row in settings: installs the pitter command on that device, changes its allowed scope, and revokes it. */
export function CliDevice({
  host,
  api,
  local,
}: {
  local: boolean
  host: HostSummary
  api: PitterClient['cliDevices']
}) {
  const { t, lang } = useI18n()
  const [device, setDevice] = useState<Device>()
  /** The install command being shown. since is the registration time then; a different one means a new registration. */
  const [shown, setShown] = useState<CliInstall & { since: number | undefined }>()
  const [left, setLeft] = useState(0)
  const [open, setOpen] = useState(false)
  const [ask, setAsk] = useState<'everywhere' | 'otherChats' | 'revoke'>()
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState<string>()
  const [error, setError] = useState<string>()
  /** It got locked while waiting, so the registration cannot be seen. */
  const [locked, setLocked] = useState(false)

  const find = useCallback(
    async (quiet = false) => (await api.list({ quiet })).find((d) => d.hostId === host.id),
    [api, host.id],
  )

  useEffect(() => {
    if (!host.isLocal) find().then(setDevice, (e: unknown) => !isDeclined(e) && setError(errorMessage(e)))
  }, [host.isLocal, find])

  useEffect(() => {
    if (!shown) return
    let blocked = false
    const tick = setInterval(() => {
      const ms = shown.expiresAt - Date.now()
      setLeft(Math.ceil(ms / 1000))
      if (ms > 0) return
      setShown(undefined)
      if (!blocked) setError(t('cliDevice.expired'))
    }, 1000)
    const poll = setInterval(() => {
      find(true)
        .then((d) => {
          setDevice(d)
          blocked = false
          setLocked(false)
          if (d && d.createdAt !== shown.since) setShown(undefined)
        })
        .catch((e: unknown) => {
          if (!isLocked(e)) return
          blocked = true
          setLocked(true)
        })
    }, POLL_MS)
    return () => {
      clearInterval(tick)
      clearInterval(poll)
    }
  }, [shown, find, t])

  if (host.isLocal) return null

  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    setError(undefined)
    setCopied(undefined)
    try {
      await work()
      setAsk(undefined)
    } catch (e) {
      const key = e instanceof ApiFailure ? REASONS[e.error.code as keyof typeof REASONS] : undefined
      if (!isDeclined(e)) setError(key ? t(key) : errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  const install = () =>
    run(async () => {
      const made = await api.install(host.id)
      setLeft(Math.ceil((made.expiresAt - Date.now()) / 1000))
      setShown({ ...made, since: device?.createdAt })
    })
  const permission = (key: 'everywhere' | 'otherChats', on: boolean) =>
    run(async () => {
      if (key === 'otherChats') await api.setOtherChats(host.id, on)
      else await api.setEverywhere(host.id, on)
      setDevice(await find())
    })
  const revoke = () =>
    run(async () => {
      await api.revoke(host.id)
      setShown(undefined)
      setDevice(await find())
    })
  const check = () =>
    run(async () => {
      const d = await find()
      setDevice(d)
      setLocked(false)
      if (d && d.createdAt !== shown?.since) setShown(undefined)
    })
  const copy = (text: string) =>
    run(async () => {
      await navigator.clipboard.writeText(text)
      setCopied(text)
    })
  const date = (ms: number) => formatDateTime(ms, lang)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <CliLine
        {...{ installed: !!device, open, busy, shown: !!shown }}
        toggle={() => {
          setOpen(!open)
          setAsk(undefined)
        }}
        install={install}
      />
      {device && open && (
        <div style={row}>
          <span style={note}>
            {t('cliDevice.registered', { time: date(device.createdAt) })}
            {' · '}
            {device.lastUsedAt === null
              ? t('cliDevice.unused')
              : t('cliDevice.lastUsed', { time: date(device.lastUsedAt) })}
          </span>
          {!shown && (
            <ActionButton size="small" disabled={busy} onClick={() => void install()}>
              {t('cliDevice.reinstall')}
            </ActionButton>
          )}
          {ask !== 'revoke' && (
            <ActionButton size="small" disabled={busy} onClick={() => setAsk('revoke')}>
              {t('cliDevice.revoke')}
            </ActionButton>
          )}
        </div>
      )}
      {shown && (
        <>
          <span style={note}>
            {t('cliDevice.help', { left: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` })}
          </span>
          {(['mac', 'windows'] as const).map((os) => (
            <div key={os} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ ...note, width: 130, flex: 'none' }}>{t(`cliDevice.${os}`)}</span>
              <code
                className="mono"
                style={{ flex: 1, minWidth: 0, fontSize: 12, overflowWrap: 'anywhere', userSelect: 'all' }}
              >
                {shown[os]}
              </code>
              <ActionButton size="small" onClick={() => void copy(shown[os])}>
                {t(copied === shown[os] ? 'cliDevice.copied' : 'cliDevice.copy')}
              </ActionButton>
            </div>
          ))}
        </>
      )}
      {locked && (
        <div style={row}>
          <ActionButton size="small" disabled={busy} onClick={() => void check()}>
            {t('lock.recheck')}
          </ActionButton>
        </div>
      )}
      {device &&
        open &&
        local &&
        (['otherChats', 'everywhere'] as const).map((key) => (
          <label key={key} style={{ ...note, display: 'flex', alignItems: 'center', gap: 8, color: 'var(--text)' }}>
            <input
              type="checkbox"
              checked={device.everywhere || !!device[key]}
              disabled={busy || (key === 'otherChats' && device.everywhere)}
              onChange={(e) => (e.target.checked ? setAsk(key) : void permission(key, false))}
            />
            <span>{t(`cliDevice.${key}`)}</span>
          </label>
        ))}
      {ask && (local || ask === 'revoke') && (
        <div style={row}>
          <span style={note}>{t(`cliDevice.${ask}Confirm`)}</span>
          <ActionButton
            size="small"
            disabled={busy}
            onClick={() => void (ask === 'revoke' ? revoke() : permission(ask, true))}
          >
            {t(ask === 'revoke' ? 'cliDevice.revokeYes' : 'cliDevice.everywhereYes')}
          </ActionButton>
          <ActionButton size="small" disabled={busy} onClick={() => setAsk(undefined)}>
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
