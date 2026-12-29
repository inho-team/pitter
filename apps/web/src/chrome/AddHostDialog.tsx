import { ActionButton } from '../theme/ActionButton.js'
import { layers } from '../theme/layers.js'
import { useState } from 'react'
import { isDeclined } from '../admin/unlock.js'
import { ApiFailure } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { DialogFrame } from '../theme/DialogFrame.js'
import { Field } from '../theme/form.js'

type Props = {
  hasLocal: boolean
  onClose(): void
  onAdd(name: string, code: string): Promise<void>
  onConnectLocal(): Promise<void>
}

export function AddHostDialog({ hasLocal, onClose, onAdd, onConnectLocal }: Props) {
  const { t } = useI18n()
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const run = async (f: () => Promise<void>) => {
    setBusy(true)
    setError(undefined)
    try {
      await f()
      onClose()
    } catch (e) {
      if (!isDeclined(e)) setError(e instanceof ApiFailure ? e.error.message : (e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <DialogFrame title={t('add.title')} maxWidth={460} zIndex={layers.dialog} onClose={onClose}>
      <form
        className="ui-form"
        onSubmit={(e) => {
          e.preventDefault()
          void run(() => onAdd(name.trim(), code.trim()))
        }}
      >
        {!hasLocal && (
          <ActionButton type="button" disabled={busy} onClick={() => void run(onConnectLocal)}>
            {t('add.connectThisMac')}
          </ActionButton>
        )}
        <Field label={t('add.name')}>
          <input
            className="ui-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('add.namePlaceholder')}
          />
        </Field>
        <Field label={t('add.code')} hint={t('add.help')}>
          <input
            className="ui-input mono"
            data-private-input=""
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder={t('add.codePlaceholder')}
            autoComplete="off"
            spellCheck={false}
          />
        </Field>
        {error && (
          <span role="alert" style={{ color: 'var(--redtext)' }}>
            {error}
          </span>
        )}
        <div className="ui-actions" style={{ justifyContent: 'flex-end' }}>
          <ActionButton type="button" onClick={onClose}>
            {t('add.cancel')}
          </ActionButton>
          <ActionButton type="submit" variant="primary" disabled={busy || !name.trim() || !code.trim()}>
            {t('add.submit')}
          </ActionButton>
        </div>
      </form>
    </DialogFrame>
  )
}
