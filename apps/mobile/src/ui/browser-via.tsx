import { isLoopbackHost, type BrowserPage } from '@pitter/protocol'
import { ScrollView } from 'react-native'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import { Button } from './parts'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

export function BrowserVia({
  page,
  control,
  disabled,
  choose,
}: {
  page: BrowserPage
  control: boolean
  disabled: boolean
  choose(host: string | null): void
}) {
  const colors = useColors()
  const hosts = useConnection().lists.hosts ?? []
  const devices = hosts.filter((h) => !h.isLocal)
  if (page.doc || !/^https?:\/\//i.test(page.url)) return null
  let local = false
  try {
    local = isLoopbackHost(new URL(page.url).hostname)
  } catch {
    return null
  }
  if (!page.via && (!local || !devices.length)) return null
  const current = page.via
    ? (devices.find((d) => d.id === page.via)?.name ?? t('browser.viaGone'))
    : (hosts.find((h) => h.isLocal)?.name ?? t('browser.viaComputer'))
  return (
    <ScrollView horizontal contentContainerStyle={{ gap: SIZES['space.2'], alignItems: 'center' }}>
      <Text
        style={{
          backgroundColor: colors.control,
          borderRadius: SIZES['radius.control'],
          paddingHorizontal: SIZES['space.3'],
          paddingVertical: SIZES['space.2'],
        }}
      >
        {t('browser.via', { host: current })}
      </Text>
      {control && page.via && <Button label={t('browser.viaHere')} disabled={disabled} onPress={() => choose(null)} />}
      {control &&
        local &&
        devices
          .filter((d) => d.id !== page.via)
          .map((d) => (
            <Button
              key={d.id}
              label={t('browser.viaOpen', { host: d.name })}
              disabled={disabled}
              onPress={() => choose(d.id)}
            />
          ))}
    </ScrollView>
  )
}
