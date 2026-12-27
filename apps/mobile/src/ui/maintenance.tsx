import type { MemoryNotice, SeenModel, MaintenanceAction } from '@pitter/protocol'
import { router } from 'expo-router'
import { useState } from 'react'
import { Alert, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import { Button, Card } from './parts'
import { Text } from './theme'

export function MaintenanceCards({ settings = false }: { settings?: boolean }) {
  const {
    lists: { maintenance },
    live,
    phase,
  } = useConnection()
  const insets = useSafeAreaInsets()
  const [busy, setBusy] = useState(false)
  if (!maintenance || phase.kind !== 'connected') return null
  const memory = settings ? undefined : maintenance.memories[0]
  const models = settings ? maintenance.models : maintenance.models.filter((m) => m.status === 'new').slice(0, 1)
  if (!memory && !models.length) return null
  async function act(item: SeenModel | MemoryNotice, action: MaintenanceAction['action'], open = false) {
    if (busy) return
    setBusy(true)
    try {
      await live.maintenance(item.id, action)
      if (open) {
        live.prepareReview(item)
        router.push({ pathname: '/new', params: { review: item.id } })
      }
    } catch {
      Alert.alert(t('maintenance.error'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <View style={settings ? {} : { position: 'absolute', top: insets.top + 52, left: 12, right: 12 }}>
      <Card style={{ padding: 12, gap: 8 }}>
        {settings && <Text>{t('maintenance.models')}</Text>}
        {memory ? (
          <>
            <Text>{t(memory.changed ? 'maintenance.changed' : 'maintenance.large', { name: memory.name })}</Text>
            <Button
              busy={busy}
              kind="primary"
              label={t('maintenance.backup')}
              onPress={() => void act(memory, 'backup', true)}
            />
            <Button disabled={busy} label={t('maintenance.later')} onPress={() => void act(memory, 'dismiss')} />
          </>
        ) : (
          models.map((m) => (
            <View key={m.id} style={{ gap: 6 }}>
              <Text>{settings ? m.id : t('maintenance.title', { model: m.id })}</Text>
              {!settings && <Text>{t('maintenance.body')}</Text>}
              <Button
                busy={busy}
                label={t('maintenance.open')}
                kind="primary"
                onPress={() => void act(m, 'later', true)}
              />
              {settings ? (
                m.status === 'muted' && (
                  <Button disabled={busy} label={t('maintenance.unmute')} onPress={() => void act(m, 'new')} />
                )
              ) : (
                <>
                  <Button disabled={busy} label={t('maintenance.later')} onPress={() => void act(m, 'later')} />
                  <Button disabled={busy} label={t('maintenance.mute')} onPress={() => void act(m, 'muted')} />
                </>
              )}
            </View>
          ))
        )}
      </Card>
    </View>
  )
}
