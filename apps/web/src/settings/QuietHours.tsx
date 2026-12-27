import { defaultQuiet } from '@pitter/protocol'
import { usePitterSettings } from './SettingsProvider.js'
import { useI18n } from '../i18n/index.js'

export function QuietHours() {
  const { settings, patch } = usePitterSettings()
  const { lang, t } = useI18n()
  const quiet = settings.notify.quiet ?? defaultQuiet
  const update = (change: Partial<typeof quiet>) => patch({ notify: { quiet: { ...quiet, ...change } } })
  return (
    <fieldset style={{ display: 'grid', gap: 8, minWidth: 0 }}>
      <legend>{t('assistant.sharedQuiet')}</legend>
      {(['from', 'until'] as const).map((k) => (
        <label key={k} className="ui-row">
          {t(`assistant.${k}`)}
          <input
            type="time"
            value={quiet[k]}
            onChange={(e) => {
              if (e.target.value) void update({ [k]: e.target.value })
            }}
          />
        </label>
      ))}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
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
      <small>{t('assistant.quietHint')}</small>
      <label>
        <input
          type="checkbox"
          checked={!!settings.notify.urgent}
          onChange={(e) => void patch({ notify: { urgent: e.target.checked } })}
        />{' '}
        {t('assistant.urgent')}
      </label>
    </fieldset>
  )
}
