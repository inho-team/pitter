import { useState } from 'react'
import { t } from '../i18n'
import { hapticsOn, saveHapticsOn } from '../state/device-prefs'
import { Card } from './parts'
import { Toggle } from './field'
import { Text } from './theme'

export function HapticsCard() {
  const [on, setOn] = useState(hapticsOn)
  const [failed, setFailed] = useState(false)
  function toggle() {
    try {
      saveHapticsOn(!on)
      setOn(!on)
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }
  return (
    <Card>
      <Toggle first label={t('settings.haptics')} help={t('settings.hapticsHelp')} on={on} onPress={toggle} />
      {failed && (
        <Text color="need" accessibilityRole="alert">
          {t('settings.hapticsFailed')}
        </Text>
      )}
    </Card>
  )
}
