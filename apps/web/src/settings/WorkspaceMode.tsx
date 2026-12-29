import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import { Row } from './SettingsControls.js'

const key = 'pitter.advancedMode'
function demoBoard() {
  const params = new URLSearchParams(window.location.search)
  return params.get('mock') === '1' && params.get('advanced') === '1'
}
function readMode() {
  if (demoBoard()) return true
  try {
    const saved = localStorage.getItem(key)
    return saved === null ? localStorage.getItem('pitter.sharedWorktreesOpen') === 'true' : saved === 'true'
  } catch {
    return false
  }
}
const Mode = createContext<{ advanced: boolean; change: (value: boolean) => void } | null>(null)
// Only the desktop shell owns this preference. Standalone tools keep their own controls.
export function WorkspaceMode({ children }: { children: ReactNode }) {
  const [advanced, set] = useState(readMode)
  useEffect(() => {
    try {
      if (demoBoard()) return
      localStorage.setItem(key, String(advanced))
    } catch {
      /* Keep the choice for this window. */
    }
  }, [advanced])
  return <Mode.Provider value={{ advanced, change: set }}>{children}</Mode.Provider>
}
export function useAdvancedMode() {
  return useContext(Mode)?.advanced ?? true
}
export function WorkspaceModeRow() {
  const mode = useContext(Mode)
  const { t } = useI18n()
  if (!mode) return null
  return (
    <div data-setting="advancedMode">
      <Row title={t('settings.advancedMode')} desc={t('settings.advancedModeDesc')}>
        <input
          type="checkbox"
          aria-label={t('settings.advancedMode')}
          style={{ accentColor: 'var(--accent)' }}
          checked={mode.advanced}
          onChange={(e) => mode.change(e.target.checked)}
        />
      </Row>
    </div>
  )
}
