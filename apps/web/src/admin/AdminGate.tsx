import { useState, type ReactNode } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'

/** An admin section. The Mac window shows it right away; phones and tablets must unlock first. The server does the blocking. */
export function AdminGate({
  unlock,
  local,
  intro,
  children,
}: {
  unlock: PitterClient['unlock']
  local: boolean
  /** Says what unlocking shows. Used where the locked section is the whole screen. */
  intro?: ReactNode
  children: ReactNode
}) {
  const [open, setOpen] = useState(() => local || !!unlock.gate.token())
  if (open) return children
  const button = <UnlockButton unlock={unlock} onOpen={() => setOpen(true)} />
  if (!intro) return button
  return (
    <section className="settings-notice">
      {intro}
      {button}
    </section>
  )
}

export function UnlockButton({ unlock, onOpen }: { unlock: PitterClient['unlock']; onOpen(): void }) {
  const { t } = useI18n()
  return (
    <button
      onClick={() => void unlock.gate.ask('unlock').then((ok) => ok && onOpen())}
      style={{
        minHeight: 44,
        padding: '0 16px',
        borderRadius: 8,
        border: '1px solid var(--ui-line)',
        color: 'var(--text)',
        fontWeight: 600,
      }}
    >
      {t('lock.open')}
    </button>
  )
}
