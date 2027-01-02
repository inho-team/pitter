import { usePitter } from '../api/store.js'
import type { TerminalPaneProps } from '../terminal/use-terminal-pane.js'
import { useI18n } from '../i18n/index.js'

export function StartupOffer({ store, pane }: Pick<TerminalPaneProps, 'store' | 'pane'>) {
  const { t } = useI18n()
  const offer = usePitter(store, (s) => s.ssh.startup?.[pane.terminalId])
  if (!offer?.ready || offer.hostId !== pane.hostId) return null
  return (
    <div className="ssh-startup">
      <code dir="ltr">{offer.command}</code>
      <button type="button" onClick={() => store.finishSshStartup(pane)}>
        {t('ssh.dismissStartup')}
      </button>
      <button type="button" onClick={() => store.finishSshStartup(pane, offer.command)}>
        {t('ssh.runStartup')}
      </button>
    </div>
  )
}
