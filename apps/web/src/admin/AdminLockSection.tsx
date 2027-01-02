import { ApiFailure, errorMessage } from '../api/api-failure.js'
import { ActionButton } from '../theme/ActionButton.js'
import type { AdminLockStatus } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { strongAdminPin } from '@pitter/protocol'
import { PIN, pinInput } from './pin.js'

const row = { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, minHeight: 36 } as const
const note = { flex: 1, minWidth: 200, fontSize: 12.5, color: 'var(--muted)', lineHeight: 1.5 } as const
const field = { ...pinInput, style: { ...pinInput.style, height: 36, fontSize: 14 } } as const

/** Sets the first PIN, or replaces the saved one after asking for it. */
function SetPinForm({
  status,
  busy,
  onSave,
  onError,
  onCancel,
}: {
  status: AdminLockStatus
  busy: boolean
  onSave: (pin: string, currentPin?: string) => Promise<boolean>
  onError: (message: string) => void
  onCancel: () => void
}) {
  const { t } = useI18n()
  const [currentPin, setCurrentPin] = useState('')
  const [pin, setPin] = useState('')
  const [again, setAgain] = useState('')
  const needsCurrentPin = status.pinSet && !PIN.test(currentPin)
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (busy) return
        if (needsCurrentPin) return onError(t('lock.checkCurrent'))
        if (!strongAdminPin(pin)) return onError(t('lock.rule'))
        if (pin !== again) return onError(t('lock.mismatch'))
        void onSave(pin, status.pinSet ? currentPin : undefined).then((saved) => {
          if (!saved) setCurrentPin('')
        })
      }}
      style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
    >
      <span style={{ ...note, flex: 'none' }}>{t('lock.rule')}</span>
      {status.pinSet && status.devices.some((d) => d.passkeys > 0) && (
        <span style={{ ...note, flex: 'none' }}>{t('lock.passkeysStay')}</span>
      )}
      {status.pinSet && (
        <input
          {...field}
          aria-label={t('lock.current')}
          placeholder={t('lock.current')}
          autoFocus
          required
          value={currentPin}
          onChange={(e) => setCurrentPin(e.target.value)}
        />
      )}
      <input
        {...field}
        aria-label={t('lock.new')}
        placeholder={t('lock.new')}
        autoFocus={!status.pinSet}
        value={pin}
        onChange={(e) => setPin(e.target.value)}
      />
      <input
        {...field}
        aria-label={t('lock.again')}
        placeholder={t('lock.again')}
        value={again}
        onChange={(e) => setAgain(e.target.value)}
      />
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <ActionButton type="button" size="small" onClick={onCancel}>
          {t('add.cancel')}
        </ActionButton>
        <ActionButton type="submit" size="small" disabled={busy || needsCurrentPin || !strongAdminPin(pin)}>
          {t('lock.save')}
        </ActionButton>
      </div>
    </form>
  )
}

/** The remote admin lock in the Mac window: sets the PIN and unlocks phones whose PIN is locked out. names holds device names. */
export function AdminLockSection({ api, names }: { api: PitterClient['adminLock']; names: Record<string, string> }) {
  const { t } = useI18n()
  const [status, setStatus] = useState<AdminLockStatus>()
  const [step, setStep] = useState<'idle' | 'set' | 'clear'>('idle')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  useEffect(() => {
    api.status().then(setStatus, (e: unknown) => setError(errorMessage(e)))
  }, [api])

  const go = (next: typeof step) => {
    setStep(next)
    setError(undefined)
  }
  const run = (work: () => Promise<AdminLockStatus>) => {
    setBusy(true)
    return work()
      .then(
        (s) => {
          setStatus(s)
          go('idle')
          return true
        },
        (e: unknown) => {
          setError(e instanceof ApiFailure && e.error.code === 'pin_wrong' ? t('lock.checkCurrent') : errorMessage(e))
          return false
        },
      )
      .finally(() => setBusy(false))
  }
  const locked = status?.devices.filter((d) => d.pinLocked) ?? []

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={row}>
        <span style={{ flex: 1, fontSize: 13, fontWeight: 600 }}>
          {t('lock.section')}
          {status && ` · ${t(status.pinSet ? 'lock.on' : 'lock.off')}`}
        </span>
        {status && step === 'idle' && (
          <ActionButton size="small" onClick={() => go('set')}>
            {t(status.pinSet ? 'lock.change' : 'lock.set')}
          </ActionButton>
        )}
        {status?.pinSet && step === 'idle' && (
          <ActionButton size="small" onClick={() => go('clear')}>
            {t('lock.remove')}
          </ActionButton>
        )}
      </div>
      {status && !status.pinSet && step === 'idle' && (
        <span style={{ ...note, flex: 'none' }}>{t('lock.isNotSet')}</span>
      )}
      {status && step === 'set' && (
        <SetPinForm
          status={status}
          busy={busy}
          onSave={(pin, currentPin) => run(() => api.setPin(pin, currentPin))}
          onError={setError}
          onCancel={() => go('idle')}
        />
      )}
      {step === 'clear' && (
        <div style={row}>
          <span style={note}>{t('lock.removeConfirm')}</span>
          <ActionButton size="small" disabled={busy} onClick={() => run(() => api.clearPin())}>
            {t('lock.removeYes')}
          </ActionButton>
          <ActionButton size="small" onClick={() => go('idle')}>
            {t('add.cancel')}
          </ActionButton>
        </div>
      )}
      {locked.map((d) => (
        <div key={d.id} style={row}>
          <span style={{ ...note, color: 'var(--redtext)' }}>
            {t('lock.deviceLocked', { name: names[d.id] ?? d.id })}
          </span>
          <ActionButton size="small" disabled={busy} onClick={() => run(() => api.reset(d.id))}>
            {t('lock.reset')}
          </ActionButton>
        </div>
      ))}
      {error && (
        <span role="alert" style={{ color: 'var(--redtext)', fontSize: 12.5 }}>
          {error}
        </span>
      )}
    </div>
  )
}
