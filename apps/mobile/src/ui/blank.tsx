import { View } from 'react-native'
import { t } from '../i18n'
import { Icon } from './icons'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

/** The work area before anything is chosen in the list. */
export function Blank() {
  const colors = useColors()
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: SIZES['space.6'] }}>
      <View style={{ alignItems: 'center', gap: SIZES['space.3'] }}>
        <Icon name="dm" size={32} color={colors.muted} />
        <Text color="muted" center>
          {t('split.empty')}
        </Text>
      </View>
    </View>
  )
}
