import { useEffect, useState } from 'react'
import type { Pane, PitterStore } from '../api/store.js'
import { isSshTerminal } from '../api/terminal-id.js'
import { useI18n } from '../i18n/index.js'
import './terminal-tools.css'

/** The card at the bottom when a terminal has ended. The last output stays visible. lost means it was cut off from the server. */
export function ExitCard({ store, pane, lost = false }: { store: PitterStore; pane: Pane; lost?: boolean }) {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  const [confirmed, setConfirmed] = useState<Pane>()
  const available = confirmed?.hostId === pane.hostId && confirmed.terminalId === pane.terminalId
  useEffect(() => {
    let active = true
    if (!isSshTerminal(pane.terminalId))
      void store
        .canResumePane(pane)
        .then((ok) => {
          if (active) setConfirmed(ok ? pane : undefined)
        })
        .catch(() => {})
    return () => {
      active = false
    }
  }, [store, pane])
  function restart(resume: boolean) {
    setBusy(true)
    store
      .restartPane(pane, resume)
      .catch(store.notify)
      .finally(() => setBusy(false))
  }
  return (
    <div className="exit-card" role="status">
      <strong>{t(lost ? 'ssh.lost' : 'term.exited')}</strong>
      <span>{t(lost ? 'ssh.lostDetail' : 'term.exitedDetail')}</span>
      <div>
        <button className="ui-btn small" onClick={() => store.closeTerminal(pane)}>
          {t('term.dismiss')}
        </button>
        {available && (
          <button className="ui-btn small primary" disabled={busy} onClick={() => restart(true)}>
            {t('term.resume')}
          </button>
        )}
        <button
          className={available ? 'ui-btn small' : 'ui-btn small primary'}
          disabled={busy}
          onClick={() => restart(false)}
        >
          {t(isSshTerminal(pane.terminalId) ? 'ssh.again' : 'term.restart')}
        </button>
      </div>
    </div>
  )
}
