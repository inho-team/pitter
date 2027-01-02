import { useI18n } from '../i18n/index.js'
import { ActionButton } from '../theme/ActionButton.js'
import { EntryPage } from './EntryPage.js'

/** When the app shell is up but the Pitter server cannot be reached (offline, Mac asleep, Pitter off). */
export function OfflineScreen({ retry }: { retry(): void }) {
  const { t } = useI18n()
  return (
    <EntryPage title={t('offline.title')} text={t('offline.body')} data-offline>
      <ActionButton type="button" variant="primary" onClick={retry}>
        {t('offline.retry')}
      </ActionButton>
      <details className="ui-more">
        <summary>{t('offline.help')}</summary>
        <ul>
          <li>{t('offline.check1')}</li>
          <li>{t('offline.check2')}</li>
          <li>{t('offline.check3')}</li>
        </ul>
      </details>
    </EntryPage>
  )
}
