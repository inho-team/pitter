import { router } from 'expo-router'
import { useConnection } from '../src/connection/provider'
import { t } from '../src/i18n'
import { Button, Screen } from '../src/ui/parts'

export default function NotFound() {
  const { session } = useConnection()
  return (
    <Screen title={t('errors.notFound')} back={false}>
      <Button
        kind="primary"
        label={t('common.home')}
        onPress={() => router.replace(session.kind === 'paired' ? '/(tabs)' : '/connect')}
      />
    </Screen>
  )
}
