import { notificationLevels } from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'
import { usePitterSettings } from './SettingsProvider.js'

export function NotificationLevel() {
  const { settings, patch, hasNotificationLevel } = usePitterSettings()
  const { t } = useI18n()
  if (!hasNotificationLevel) return null
  return (
    <section className="prefs-group" role="radiogroup" aria-label={t('settings.notify.level')}>
      <div className="prefs-title">
        <h3 className="settings-caption">{t('settings.notify.level')}</h3>
      </div>
      <div className="prefs-list">
        {notificationLevels.map((level) => (
          <label key={level}>
            <span>{t(`settings.notify.${level}`)}</span>
            <input
              type="radio"
              name="notification-level"
              checked={settings.notify.level === level}
              onChange={() => void patch({ notify: { level } })}
            />
          </label>
        ))}
      </div>
      <p className="ui-hint">{t('settings.notify.levelHelp')}</p>
    </section>
  )
}
