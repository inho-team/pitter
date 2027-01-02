import type { HostSummary } from '@pitter/protocol'
import { useState } from 'react'
import { useI18n } from '../i18n/index.js'
import { ActionButton } from '../theme/ActionButton.js'

const note = { fontSize: 12, color: 'var(--muted)', lineHeight: 1.5 } as const
const LATEST = 'https://github.com/inho-team/pitter-releases/releases/latest/download/'

/**
 * Downloads the latest install bundle and runs it. release.yml publishes the files under these names.
 * A browser download would be quarantined on macOS and blocked from running, so both use curl.
 */
export const INSTALL_COMMANDS = {
  windows: `$d="$env:TEMP\\pitter-background"; curl.exe -fL ${LATEST}pitter-background-win-x64.zip -o "$d.zip"; if ($?) { Expand-Archive "$d.zip" $d -Force; & "$d\\pitter-background\\node.exe" "$d\\pitter-background\\daemon.mjs" install }`,
  mac: `d=$(mktemp -d) && curl -fL ${LATEST}pitter-background-mac-arm64.zip -o "$d/p.zip" && unzip -q "$d/p.zip" -d "$d" && "$d/pitter-background/runtime/node" "$d/pitter-background/daemon.mjs" install`,
} as const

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
