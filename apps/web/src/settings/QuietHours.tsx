import { defaultQuiet } from '@pitter/protocol'
import { usePitterSettings } from './SettingsProvider.js'
import { useI18n } from '../i18n/index.js'

export function QuietHours() {
  const { settings, patch } = usePitterSettings()
  const { lang, t } = useI18n()
  const quiet = settings.notify.quiet ?? defaultQuiet
  const update = (change: Partial<typeof quiet>) => patch({ notify: { quiet: { ...quiet, ...change } } })
  return (
    <section className="prefs-group" role="group" aria-label={t('assistant.sharedQuiet')}>
      <div className="prefs-title">
        <h3 className="settings-caption">{t('assistant.sharedQuiet')}</h3>
      </div>
      <div className="prefs-list">
        {(['from', 'until'] as const).map((k) => (
          <label key={k}>
            <span>{t(`assistant.${k}`)}</span>
            <input
              type="time"
              value={quiet[k]}
              onChange={(e) => {
                if (e.target.value) void update({ [k]: e.target.value })
              }}
            />
          </label>
        ))}
        <div className="prefs-days">
          {[1, 2, 3, 4, 5, 6, 0].map((day) => (
            <label key={day}>
              <input
                type="checkbox"
                checked={quiet.days.includes(day)}
                onChange={(e) =>
                  void update({ days: e.target.checked ? [...quiet.days, day] : quiet.days.filter((d) => d !== day) })
                }
              />
              {new Date(2026, 0, 4 + day).toLocaleDateString(lang, { weekday: 'short' })}
            </label>
          ))}
        </div>
        <label>
          <span>{t('assistant.urgent')}</span>
          <input
            type="checkbox"
            checked={!!settings.notify.urgent}
            onChange={(e) => void patch({ notify: { urgent: e.target.checked } })}
          />
        </label>
      </div>
      <p className="ui-hint">{t('assistant.quietHint')}</p>
    </section>
  )
}
