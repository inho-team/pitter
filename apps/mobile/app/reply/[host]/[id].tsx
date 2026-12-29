import { isPendingAsk } from '@pitter/protocol'
import { Redirect, router, useLocalSearchParams } from 'expo-router'
import { useLayoutEffect, useRef } from 'react'
import { View } from 'react-native'
import { type Connection, useConnection, useTalk } from '../../../src/connection/provider'
import { notificationReply } from '../../../src/connection/reply'
import { t } from '../../../src/i18n'
import { gate } from '../../../src/state/press'
import { whoIs } from '../../../src/state/views'
import { unlockReply } from '../../../src/ui/app-lock'
import { AskCard } from '../../../src/ui/ask'
import { AskContext } from '../../../src/ui/ask-context'
import { Button, Card, Screen } from '../../../src/ui/parts'
import { Text } from '../../../src/ui/theme'
import { SIZES } from '../../../src/ui/tokens'

export default function Reply() {
  const { session } = useConnection()
  if (session.kind !== 'paired') return <Redirect href="/connect" />
  return <PairedReply session={session} />
}

function PairedReply({ session }: { session: Extract<Connection['session'], { kind: 'paired' }> }) {
  const { host, id, askId } = useLocalSearchParams<{ host: string; id: string; askId?: string }>()
  const ref = { hostId: host, sessionId: id }
  const { lists, phase } = useConnection()
  const talk = useTalk(ref)
  const who = whoIs(lists, ref)
  const original = talk.items.some((i) => i.handoff?.from.sessionId === id)
  const live = talk.phase === 'live' && phase.kind === 'connected'
  const item = live && !original ? talk.items.find((i) => isPendingAsk(i) && (!askId || i.id === askId)) : undefined
  const past = live && askId ? talk.items.find((i) => i.id === askId && !isPendingAsk(i)) : undefined
  // Never answer another question from an old notification. Only say that one is waiting in the chat.
  const newer = live && !original && !item && talk.items.some(isPendingAsk)
  const talkButton = (
    <Button
      label={t(newer ? 'ask.newer' : 'ask.talk')}
      kind={item ? 'secondary' : 'primary'}
      onPress={() => router.replace({ pathname: '/session/[host]/[id]', params: { host, id } })}
    />
  )
  const key = JSON.stringify([host, id, item?.id, item?.revision])
  const current = useRef<string | undefined>(undefined)
  useLayoutEffect(() => {
    gate.changed()
    current.current = key
    return () => {
      current.current = undefined
    }
  }, [key, session])
  const { credentials } = session
  const send = () => notificationReply(fetch, credentials, unlockReply, () => current.current === key)
  const reply: Pick<import('../../../src/state/live').Live, 'approve' | 'answer'> = {
    answer: (...args) => send().answer(...args),
    approve: (...args) => send().approve(...args),
  }
  return (
    <Screen back linked title={who.name} subtitle={[who.host, who.branch].filter(Boolean).join(' · ')}>
      <View style={{ gap: SIZES['space.6'], paddingVertical: SIZES['space.6'] }}>
        {item ? (
          <>
            <AskCard key={key} session={ref} item={item} reply={reply} />
            <AskContext session={ref} id={item.id} talk={talk} />
          </>
        ) : (
          <View style={{ gap: SIZES['space.2'] }}>
            <Text kind="row-title" color="strong" accessibilityLiveRegion="polite">
              {t(phase.kind !== 'connected' ? 'ask.offline' : talk.phase === 'loading' ? 'common.loading' : 'ask.gone')}
            </Text>
            {live && <Text color="muted">{t(newer ? 'ask.newerHelp' : 'ask.goneHelp')}</Text>}
          </View>
        )}
        {past && (
          <Card style={{ padding: SIZES['space.4'] }}>
            <AskCard session={ref} item={past} />
          </Card>
        )}
        {talkButton}
      </View>
    </Screen>
  )
}
