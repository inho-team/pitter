import * as Updates from 'expo-updates'
import { useState } from 'react'
import { View } from 'react-native'
import { lang, t } from '../i18n'
import { fetchUpdate, useUpdateAction } from '../updates'
import { Button, Fact } from './parts'
import { Text } from './theme'
import { SIZES } from './tokens'

/** If running a version received after installation, show when that version was released. */
export function UpdateFact() {
  if (Updates.isEmbeddedLaunch || !Updates.createdAt) return null
  const when = Updates.createdAt.toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' })
  return <Fact name={t('update.applied')} value={when} />
}

export function UpdateCheck() {
  const { isUpdatePending } = Updates.useUpdates()
  const [state, setState] = useState<'idle' | 'busy' | 'latest' | 'failed'>('idle')
  const action = useUpdateAction(isUpdatePending)
  if (!Updates.isEnabled) return null
  if (isUpdatePending)
    return (
      <View>
        <Button label={t('update.restartNow')} busy={action.busy} onPress={action.run} />
        {action.error && <Text accessibilityLiveRegion="polite">{t(action.error)}</Text>}
      </View>
    )
  const check = async () => {
    setState('busy')
    try {
      setState((await fetchUpdate()) === 'none' ? 'latest' : 'idle')
    } catch (e) {
      console.warn('Update check failed', e)
      setState('failed')
    }
  }
  return (
    <View style={{ gap: SIZES['space.2'] }}>
      <Button label={t('update.check')} busy={state === 'busy'} onPress={() => void check()} />
      {(state === 'latest' || state === 'failed') && (
        <Text kind="caption" color="muted" center accessibilityLiveRegion="polite">
          {t(`update.${state}`)}
        </Text>
      )}
    </View>
  )
}
