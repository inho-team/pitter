import { useState } from 'react'
import { isDeclined } from '../admin/unlock.js'
import { ApiFailure, type PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { ActionButton } from '../theme/ActionButton.js'
import { DialogFrame } from '../theme/DialogFrame.js'
import { layers } from '../theme/layers.js'
import { DAEMON_REASONS as REASONS } from './daemon-reasons.js'
import './devices.css'

const note = { fontSize: 12, color: 'var(--muted)', lineHeight: 1.5 } as const

/** Registers a computer with the code that its background app made. */
export function AddComputer({ api, onClose }: { api: Pick<PitterClient['daemon'], 'register'>; onClose(): void }) {
  const { t } = useI18n()
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const ready = !busy && !!name.trim() && !!code.trim()
  async function register() {
    if (!ready) return
    setBusy(true)
    setError(undefined)
    try {
      await api.register(name.trim(), code.trim())
      onClose()
    } catch (e) {
      const key = e instanceof ApiFailure ? REASONS[e.error.code as keyof typeof REASONS] : undefined
      if (!isDeclined(e)) setError(t(key ?? 'daemonLink.failed'))
    } finally {
      setCode('')
      setBusy(false)
    }
  }
  return (
    <DialogFrame title={t('daemonLink.add')} maxWidth={440} zIndex={layers.nested} onClose={onClose}>
      <form
        aria-label={t('daemonLink.add')}
        onSubmit={(e) => {
          e.preventDefault()
          void register()
        }}
        className="device-sheet"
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
          <ActionButton size="small" type="button" disabled={busy} onClick={onClose}>
            {t('add.cancel')}
          </ActionButton>
        </div>
      </form>
    </DialogFrame>
  )
}
