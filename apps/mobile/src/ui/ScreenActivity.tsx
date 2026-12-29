import { View } from 'react-native'
import { t } from '../i18n'
import type { ScreenView } from '../state/screen'
import { Button } from './buttons'
import { Text } from './theme'
import { SIZES } from './tokens'

const actions = ['click', 'scroll', 'key', 'type', 'set', 'drag', 'paste', 'action'] as const
export function ScreenActivity({ view, transfer }: { view: ScreenView; transfer: () => void }) {
  const item = view.activity
  if (!item || item.state === 'idle') return null
  const key = actions.find((k) => k === item.action)
  const action = key ? t(`computer.act.${key}`) : item.action === 'open' ? t('screen.openApp') : undefined
  return (
    <View style={{ paddingHorizontal: SIZES['space.4'], paddingVertical: SIZES['space.2'], gap: SIZES['space.2'] }}>
      <Text kind="support" accessibilityLiveRegion="polite">
        {[t(`screen.${item.state}`), item.app, action, item.target, item.reason].filter(Boolean).join(' · ')}
      </Text>
      {view.canTransfer && item.state !== 'other' && (
        <Button label={t(item.state === 'user' ? 'screen.handover' : 'screen.takeover')} onPress={transfer} />
      )}
    </View>
  )
}
