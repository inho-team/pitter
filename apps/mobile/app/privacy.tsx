import { policySections } from '../src/i18n/privacy'
import { View } from 'react-native'
import { t } from '../src/i18n'
import { Screen } from '../src/ui/parts'
import { PrivacyLink } from '../src/ui/privacy-link'
import { Text } from '../src/ui/theme'
import { SIZES } from '../src/ui/tokens'

export default function Privacy() {
  return (
    <Screen back title={t('privacy.title')}>
      <View style={{ gap: SIZES['space.4'] }}>
        <PrivacyLink />
        {policySections.map((section) => (
          <View key={section} style={{ gap: SIZES['space.2'] }}>
            <Text kind="row-title" color="strong" accessibilityRole="header">
              {t(`privacy.${section}`)}
            </Text>
            <Text selectable>{t(`privacy.${section}Body`)}</Text>
          </View>
        ))}
      </View>
    </Screen>
  )
}
