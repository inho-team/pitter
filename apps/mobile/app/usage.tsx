import { Screen } from '../src/ui/parts'
import { UsageCards } from '../src/ui/usage'
import { t } from '../src/i18n'

/** Opened from a usage notification. */
export default function Usage() {
  return (
    <Screen back linked title={t('usage.title')}>
      <UsageCards />
    </Screen>
  )
}
