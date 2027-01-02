import type { MemoryNotice, SeenModel, MaintenanceAction } from '@pitter/protocol'
import { router } from 'expo-router'
import { useState } from 'react'
import { Alert, View } from 'react-native'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import { Button, Card } from './parts'
import { Text } from './theme'
import { SIZES } from './tokens'

export function MaintenanceCards({ settings = false }: { settings?: boolean }) {
  const {
    lists: { maintenance },
    live,
    phase,
  } = useConnection()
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
    <View style={settings ? {} : { marginTop: SIZES['space.6'] }}>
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
            <Button
              kind="text"
              disabled={busy}
              label={t('maintenance.later')}
              onPress={() => void act(memory, 'dismiss')}
            />
          </>
        ) : (
          models.map((m) => (
            <View key={m.id} style={{ gap: 6 }}>
              <Text>{settings ? m.id : t('maintenance.reviewTitle')}</Text>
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
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center' }}>
                  <Button
                    kind="text"
                    disabled={busy}
                    label={t('maintenance.later')}
                    onPress={() => void act(m, 'later')}
                  />
                  <Button
                    kind="text"
                    disabled={busy}
                    label={t('maintenance.mute')}
                    onPress={() => void act(m, 'muted')}
                  />
                </View>
              )}
            </View>
          ))
        )}
      </Card>
    </View>
  )
}
