import type { SlotAction, SlotStatus } from '@pitter/protocol'
import { router, useFocusEffect } from 'expo-router'
import { useState, useRef, useCallback } from 'react'
import { View } from 'react-native'
import { call, RequestFailed } from '../connection/api'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import { Button, Card } from './parts'
import { Text } from './theme'

export function SlotCard() {
  const { session, phase } = useConnection()
  const credentials = session.kind === 'paired' && phase?.kind === 'connected' ? session.credentials : undefined
  const [status, set] = useState<SlotStatus & { readAt: number }>()
  const [failed, fail] = useState(false)
  const rev = useRef(0)
  const update = useCallback(
    async (action?: SlotAction) => {
      if (!credentials) return
      const n = ++rev.current
      try {
        const result = (await call(
          fetch,
          credentials,
          '/api/v1/ai-slots',
          action ? { method: 'POST', body: action } : {},
        )) as SlotStatus
        if (n === rev.current) {
          set({ ...result, readAt: Date.now() })
          fail(false)
        }
      } catch (error) {
        if (n !== rev.current) return
        if (action && error instanceof RequestFailed && error.code === 'locked') {
          router.push('/admin')
          return
        }
        fail(true)
      }
    },
    [credentials],
  )
  useFocusEffect(
    useCallback(() => {
      set(undefined)
      void update()
      const timer = setInterval(() => void update(), 5000)
      return () => {
        rev.current++
        clearInterval(timer)
      }
    }, [update]),
  )
  if (!credentials) return null
  const s = status
  return (
    <Card style={{ padding: 12, gap: 8 }}>
      <Text kind="row-title">{t('slots.title')}</Text>
      {failed && (
        <>
          <Text>{t('slots.failed')}</Text>
          <Button label={t('slots.refresh')} onPress={() => void update()} />
        </>
      )}
      {s && (
        <>
          <Text>
            {t('slots.summary', {
              used: s.running.length,
              limit: s.limit,
              queued: s.queue.length,
              waiting: s.waiting.length,
            })}
          </Text>
          <Text>{t(`slots.${s.pressure}`)}</Text>
          {s.queue.map((r, i) => (
            <View key={r.id} style={{ gap: 6 }}>
              <Text>
                {i + 1}. {t(r.urgent ? 'slots.urgent' : r.direct ? 'slots.direct' : 'slots.bot')} ·{' '}
                {r.sessionId.slice(0, 8)} ·{' '}
                {t('slots.elapsed', { n: Math.max(0, Math.floor((s.readAt - r.since) / 1000)) })}
              </Text>
              {r.direct && !r.urgent && (
                <Button label={t('slots.mark')} onPress={() => void update({ op: 'urgent', id: r.id })} />
              )}
              <Button label={t('slots.cancel')} onPress={() => void update({ op: 'cancel', id: r.id })} />
            </View>
          ))}
          {s.waiting.map((r) => (
            <Text key={r.id}>
              {r.sessionId.slice(0, 8)} · {r.reason && t(`slots.${r.reason}`)}
            </Text>
          ))}
          <Text>{t('slots.resources', { build: usage(s.resources.build), device: usage(s.resources.device) })}</Text>
          {!!s.review.length && <Text>{t('slots.review', { n: s.review.length })}</Text>}
          <Text>{t('slots.external', { n: s.external.length })}</Text>
        </>
      )}
    </Card>
  )
}

function usage(value: SlotStatus['resources']['build']) {
  return value ? value.used + '/' + value.limit : '—'
}
