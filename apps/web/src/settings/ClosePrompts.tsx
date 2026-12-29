import { setAsksBefore, useAsksBefore, type ClosePrompt } from '../chrome/close-prompts.js'
import { useI18n } from '../i18n/index.js'

function Ask({ what }: { what: ClosePrompt }) {
  const { t } = useI18n()
  return (
    <label>
      <span>{t(what === 'pinned' ? 'settings.askPinned' : 'settings.askRunning')}</span>
      <input
        type="checkbox"
        checked={useAsksBefore(what)}
        onChange={(e) => setAsksBefore(what, e.currentTarget.checked)}
      />
    </label>
  )
}

/** Where to undo "Don't ask again". */
export function ClosePrompts() {
  const { t } = useI18n()
  return (
    <section className="prefs-group">
      <div className="prefs-title">
        <h3 className="settings-caption">{t('settings.closing')}</h3>
      </div>
      <div className="prefs-list">
        <Ask what="running" />
        <Ask what="pinned" />
      </div>
    </section>
  )
}
