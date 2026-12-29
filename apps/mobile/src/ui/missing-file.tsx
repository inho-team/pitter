import { router } from 'expo-router'
import { t } from '../i18n'
import { Button, Screen } from './parts'
import { Text } from './theme'

type Destination = { id: string; host?: undefined; changes?: never } | { id: string; host: string; changes?: boolean }

export function MissingFile({ host, id, changes }: Destination) {
  const open = () => {
    if (host === undefined) router.replace({ pathname: '/server-files/[id]', params: { id } })
    else if (changes) router.replace({ pathname: '/changes/[host]/[id]', params: { host, id } })
    else router.replace({ pathname: '/files/[host]/[id]', params: { host, id } })
  }
  return (
    <Screen title={t(changes ? 'detail.changes' : 'detail.files')} back>
      <Text>{t('files.missingPath')}</Text>
      <Button kind="primary" label={t(changes ? 'detail.changes' : 'files.open')} onPress={open} />
    </Screen>
  )
}
