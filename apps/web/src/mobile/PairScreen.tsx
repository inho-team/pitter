import { errorMessage } from '../api/api-failure.js'
import type { WhoAmI } from '@pitter/protocol'
import { useState } from 'react'
import { useI18n } from '../i18n/index.js'
import { ActionButton } from '../theme/ActionButton.js'
import { EntryPage } from './EntryPage.js'

type Props = {
  /** The code to prefill when opened through a link (/pair?code=). */
  code?: string
  claim(code: string, name: string): Promise<WhoAmI>
  onDone(who: WhoAmI): void
  /** Guidance to add to the home screen first when opened in iPhone Safari (home screen apps keep separate cookies). */
  installHint?: boolean
  /** When opened on a remote desktop (Windows): calls it a computer instead of a phone. */
  computer?: boolean
}

const CODE = /^[A-HJ-NP-Z2-9]{8}$/

/** The phone registration screen. Sends the one-time code from Pitter on the Mac and this phone's name, and the server sets the device cookie. */
export function PairScreen({ code: initial = '', claim, onDone, installHint = false, computer = false }: Props) {
  const { t } = useI18n()
  const [code, setCode] = useState(initial.toUpperCase())
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const ready = CODE.test(code) && name.trim().length > 0
  // The size stays inline so a narrow desktop window also gets a field large enough to tap. The rest comes from ui-input.
  const input = { height: 48, padding: '0 14px', borderRadius: 10, fontSize: 16 } as const
  return (
    <EntryPage
      title={t(computer ? 'pair.pc.title' : 'pair.title')}
      text={initial ? t('pair.body') : t('pair.needCode')}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!ready || busy) return
          setBusy(true)
          setError(undefined)
          claim(code, name.trim())
            .then(onDone)
            .catch((err: unknown) => setError(errorMessage(err)))
            .finally(() => setBusy(false))
        }}
        style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
      >
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text3)' }}>{t('pair.code')}</span>
          <input
            className="ui-input mono"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase().replace(/\s/g, ''))}
            maxLength={8}
            autoCapitalize="characters"
            autoComplete="off"
            style={{ ...input, letterSpacing: '.12em' }}
          />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text3)' }}>
            {t(computer ? 'pair.pc.name' : 'pair.name')}
          </span>
          <input
            className="ui-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t(computer ? 'pair.pc.namePlaceholder' : 'pair.namePlaceholder')}
            maxLength={60}
            style={input}
          />
        </label>
        {error && <div style={{ color: 'var(--redtext)', fontSize: 13 }}>{error}</div>}
        <ActionButton type="submit" variant="primary" disabled={!ready || busy}>
          {t(computer ? 'pair.pc.submit' : 'pair.submit')}
        </ActionButton>
      </form>
      {installHint && (
        <details className="ui-more" data-install-hint>
          <summary>{t('pair.install')}</summary>
          <p>{t('pair.installHint')}</p>
        </details>
      )}
    </EntryPage>
  )
}
