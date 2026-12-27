import { useState } from 'react'
import { Linking, View } from 'react-native'
import { lang, t } from '../i18n'
import { Button } from './parts'
import { Text } from './theme'
import { SIZES } from './tokens'

const url = 'https://pitter.iknow.run/privacy' + (lang === 'ko' ? '' : '#en')

export function PrivacyLink() {
  const [failed, setFailed] = useState(false)
  const open = async () => {
    setFailed(false)
    try {
      await Linking.openURL(url)
    } catch {
      setFailed(true)
    }
  }
  return (
    <View style={{ gap: SIZES['space.1'] }}>
      <Button label={t('privacy.online')} onPress={() => void open()} />
      {failed && (
        <Text kind="support" color="muted" selectable>
          {url}
        </Text>
      )}
      {failed && (
        <Text color="need" accessibilityRole="alert">
          {t('privacy.failed')}
        </Text>
      )}
    </View>
  )
}
