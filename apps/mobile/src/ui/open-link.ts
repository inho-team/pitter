import { Alert, Linking } from 'react-native'
import { t } from '../i18n'

export async function openLink(url: string) {
  try {
    await Linking.openURL(url)
  } catch {
    Alert.alert(t('link.openFailed'))
  }
}
