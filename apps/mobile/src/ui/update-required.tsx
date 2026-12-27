import type * as Updates from 'expo-updates'
import { ScrollView } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { t } from '../i18n'
import { useUpdateAction } from '../updates'
import { CoveredModal } from './app-lock'
import { Button, Card } from './parts'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

export function UpdateRequired({ update }: { update: ReturnType<typeof Updates.useUpdates> }) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { busy, error, run } = useUpdateAction(update.isUpdatePending, true)
  const downloading = update.isDownloading || (busy && !update.isUpdatePending)
  const pad = SIZES['space.4']
  return (
    <CoveredModal visible onRequestClose={() => {}} presentationStyle="fullScreen">
      <ScrollView
        accessibilityViewIsModal
        style={{ backgroundColor: colors.canvas }}
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: 'center',
          alignItems: 'center',
          paddingTop: insets.top + pad,
          paddingBottom: insets.bottom + pad,
          paddingLeft: insets.left + pad,
          paddingRight: insets.right + pad,
        }}
      >
        <Card style={{ width: '100%', maxWidth: 440, padding: pad, gap: pad }}>
          <Text kind="screen-title" color="strong" accessibilityRole="header">
            {t('update.required.title')}
          </Text>
          <Text>{t('update.required.body')}</Text>
          {error && <Text accessibilityLiveRegion="polite">{t(error)}</Text>}
          <Button
            kind="primary"
            label={t(downloading ? 'update.fetching' : error ? 'update.retry' : 'update.required.action')}
            busy={busy || downloading}
            onPress={run}
          />
        </Card>
      </ScrollView>
    </CoveredModal>
  )
}
