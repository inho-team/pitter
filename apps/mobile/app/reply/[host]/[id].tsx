import { isPendingAsk } from '@pitter/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { useLayoutEffect, useRef } from 'react'
import { useConnection, useTalk } from '../../../src/connection/provider'
import { notificationReply } from '../../../src/connection/reply'
import { t } from '../../../src/i18n'
import { gate } from '../../../src/state/press'
import { whoIs } from '../../../src/state/views'
import { unlockReply } from '../../../src/ui/app-lock'
import { AskCard } from '../../../src/ui/ask'
import { Button, Screen } from '../../../src/ui/parts'
import { Text } from '../../../src/ui/theme'

export default function Reply() {
  const { host, id, askId } = useLocalSearchParams<{ host: string; id: string; askId?: string }>()
  const ref = { hostId: host, sessionId: id }
  const { session, lists, phase } = useConnection()
  const talk = useTalk(ref)
  const who = whoIs(lists, ref)
  const original = talk.items.some((i) => i.handoff?.from.sessionId === id)
  const item =
    talk.phase === 'live' && phase.kind === 'connected' && !original
      ? talk.items.find((i) => isPendingAsk(i) && (!askId || i.id === askId))
      : undefined
  const key = JSON.stringify([host, id, item?.id, item?.revision])
  const current = useRef<string | undefined>(undefined)
  useLayoutEffect(() => {
    gate.changed()
    current.current = key
    return () => {
      current.current = undefined
    }
  }, [key, session])
  if (session.kind !== 'paired') return null
  const { credentials } = session
  const send = () => notificationReply(fetch, credentials, unlockReply, () => current.current === key)
  const reply: Pick<import('../../../src/state/live').Live, 'approve' | 'answer'> = {
    answer: (...args) => send().answer(...args),
    approve: (...args) => send().approve(...args),
  }
  return (
    <Screen back linked title={who.name} subtitle={[who.host, who.branch].filter(Boolean).join(' · ')}>
      {item ? (
        <AskCard key={key} session={ref} item={item} reply={reply} />
      ) : (
        <Text accessibilityLiveRegion="polite">
          {t(phase.kind !== 'connected' ? 'ask.offline' : talk.phase === 'loading' ? 'common.loading' : 'ask.gone')}
        </Text>
      )}
      <Button
        label={t('ask.talk')}
        onPress={() => router.replace({ pathname: '/session/[host]/[id]', params: { host, id } })}
      />
    </Screen>
  )
}
