import { notificationLevels } from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'
import { usePitterSettings } from './SettingsProvider.js'

export function NotificationLevel() {
  const { settings, patch, hasNotificationLevel } = usePitterSettings()
  const { t } = useI18n()
  if (!hasNotificationLevel) return null
  return (
    <fieldset style={{ border: 0, margin: 0, padding: 0, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
      <legend>{t('settings.notify.level')}</legend>
      {notificationLevels.map((level) => (
        <label key={level} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <input
            type="radio"
            name="notification-level"
            checked={settings.notify.level === level}
            onChange={() => void patch({ notify: { level } })}
          />
          {t(`settings.notify.${level}`)}
        </label>
      ))}
      <span style={{ width: '100%', fontSize: 12, color: 'var(--muted)', lineHeight: 1.5 }}>
        {t('settings.notify.levelHelp')}
      </span>
    </fieldset>
  )
}
