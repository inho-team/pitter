import * as Updates from 'expo-updates'
import { View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { lang, t } from '../i18n'
import { useUpdateAction } from '../updates'
import { Button } from './parts'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

type Props = {
  update: ReturnType<typeof Updates.useUpdates>
  later(): void
  onHeight(height: number): void
}

export function UpdateBanner({ update, later, onHeight }: Props) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { busy, error, setError, run } = useUpdateAction(update.isUpdatePending)
  const downloading = update.isDownloading || (busy && !update.isUpdatePending)
  const date = update.downloadedUpdate?.createdAt ?? update.availableUpdate?.createdAt ?? Updates.createdAt
  const gap = SIZES['space.2']
  return (
    <View
      onLayout={(event) => onHeight(event.nativeEvent.layout.height)}
      accessibilityLiveRegion="polite"
      style={{
        backgroundColor: colors.raised,
        paddingLeft: insets.left + gap,
        paddingRight: insets.right + gap,
        paddingVertical: gap,
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap,
      }}
    >
      <View style={{ flexGrow: 1, flexBasis: 116 }}>
        <Text kind="row-title" color="strong">
          {t('update.banner.title')}
        </Text>
        {date && (
          <Text kind="caption" color="muted">
            {date.toLocaleDateString(lang)}
          </Text>
        )}
      </View>
      <Button
        kind="primary"
        label={t(downloading ? 'update.fetching' : 'update.restartNow')}
        busy={busy || downloading}
        onPress={run}
      />
      <Button
        label={t('update.later')}
        disabled={busy}
        onPress={() => {
          try {
            later()
          } catch {
            setError('update.saveFailed')
          }
        }}
      />
      {error && <Text kind="caption">{t(error)}</Text>}
    </View>
  )
}
