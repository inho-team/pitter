import type { HostSummary } from '@pitter/protocol'
import { useState } from 'react'
import { useI18n } from '../i18n/index.js'
import { ActionButton } from '../theme/ActionButton.js'
import { INSTALL_COMMANDS } from './install-commands.js'

const note = { fontSize: 12, color: 'var(--muted)', lineHeight: 1.5 } as const

/** How to update a background app that cannot be updated from here. */
export function DaemonInstall({ installer }: { installer: NonNullable<HostSummary['daemon']>['installer'] }) {
  const { t } = useI18n()
  const [copied, setCopied] = useState<boolean>()
  if (!installer) return <span style={note}>{t('daemonLink.updateManual')}</span>
  const command = INSTALL_COMMANDS[installer]
  const copy = () =>
    navigator.clipboard.writeText(command).then(
      () => setCopied(true),
      () => setCopied(false),
    )
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 8 }}>
      <span style={note}>
        {t(installer === 'mac' ? 'daemonLink.updateManualMac' : 'daemonLink.updateManualWindows')}
      </span>
      <code
        className="mono"
        style={{ ...note, color: 'var(--text)', overflowWrap: 'anywhere', userSelect: 'text', minWidth: 0 }}
      >
        {command}
      </code>
      <ActionButton size="small" onClick={() => void copy()}>
        {t('daemonLink.copyCommand')}
      </ActionButton>
      {copied !== undefined && (
        <span role="status" style={note}>
          {t(copied ? 'daemonLink.commandCopied' : 'daemonLink.commandCopyFailed')}
        </span>
      )}
    </div>
  )
}
