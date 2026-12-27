import { useState, type ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import { useStartAgentSettings } from '../settings/SettingsProvider.js'
import { startAgents } from './start-agents.js'

export function StartAgentRows({
  available,
  recent,
  empty,
  onSettings,
  children,
}: {
  available: string[]
  recent: string[]
  empty: ReactNode
  onSettings: (() => void) | undefined
  children: (id: string) => ReactNode
}) {
  const { t } = useI18n()
  const { settings } = useStartAgentSettings()
  const [expanded, setExpanded] = useState(false)
  const { visible, hidden, order } = startAgents(available, settings.startAgentLayout, recent)
  if (!order.length) return empty
  return (
    <>
      {visible.map(children)}
      {hidden.length > 0 && (
        <div className="start-agent-actions">
          <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded
              ? t('menu.hideHiddenAgents')
              : hidden.length === 1
                ? t('menu.hiddenAgent')
                : t('menu.hiddenAgents', { n: hidden.length })}
          </button>
          {onSettings && (
            <button type="button" onClick={onSettings}>
              {t('menu.openAgentMenuSettings')}
            </button>
          )}
        </div>
      )}
      {expanded && hidden.map(children)}
    </>
  )
}
