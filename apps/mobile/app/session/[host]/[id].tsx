import { MuteButton } from '../../../src/ui/mute-button'
import { useViewing } from '../../../src/ui/use-viewing'
import { isPendingAsk } from '@pitter/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { useLayoutEffect, useState } from 'react'
import { Alert, View } from 'react-native'
import { useConnection, useTalk } from '../../../src/connection/provider'
import { t } from '../../../src/i18n'
import { gate } from '../../../src/state/press'
import { spacesOf } from '../../../src/state/spaces'
import { findWorktree, findSession, sessionStatus, whoIs, type SessionRef } from '../../../src/state/views'
import { assistantName } from '../../../src/ui/names'
import { useDraft } from '../../../src/state/device-drafts'
import { Composer, quoteDraft } from '../../../src/ui/composer'
import { Button, IconButton, Note, openOptions, openTerminal, Screen, StatusLabel } from '../../../src/ui/parts'
import { SpaceStrip } from '../../../src/ui/space'
import { TalkList } from '../../../src/ui/talk'
import { Text } from '../../../src/ui/theme'
import { SIZES } from '../../../src/ui/tokens'

export default function Session() {
  const { host, id } = useLocalSearchParams<{ host: string; id: string }>()
  useViewing(host, id)
  const { lists } = useConnection()
  const session = { hostId: host, sessionId: id }
  const s = findSession(lists, session)
  const who = whoIs(lists, session)
  const head = {
    back: true,
    linked: true,
    title: who.assistant ? assistantName(lists) : who.name,
    subtitle: [who.host, who.branch, s?.model ?? s?.agent].filter(Boolean).join(' · '),
    ...(s
      ? {
          action: (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: SIZES['space.1'] }}>
              <MuteButton scope="session" hostId={host} id={id} />
              <StatusLabel status={sessionStatus(lists, s)} />
              {s.terminalId === undefined && (
                <IconButton name="settings" label={t('options.open')} onPress={() => openOptions(session)} />
              )}
            </View>
          ),
        }
      : {}),
  }
  const terminalId = s?.terminalId
  if (s && terminalId !== undefined)
    return (
      <Screen {...head}>
        {s.lastMessage && <Text selectable>{s.lastMessage}</Text>}
        <Note action={<Button kind="primary" label={t('term.show')} onPress={() => openTerminal(host, terminalId)} />}>
          {t('talk.terminal')}
        </Note>
      </Screen>
    )
  return <Chat key={`${host}/${id}`} session={session} head={head} />
}

/** Also subscribes to a new chat that is not in the list yet. The computer tells us whether the chat is closed. */
function Chat({ session, head }: { session: SessionRef; head: Omit<Parameters<typeof Screen>[0], 'children'> }) {
  const { turnId } = useLocalSearchParams<{ turnId?: string }>()
  const talk = useTalk(session)
  const reply = useDraft(quoteDraft(session))
  const { live } = useConnection()
  const [loading, setLoading] = useState(false)
  const { lists } = useConnection()
  const original = talk.items.some((i) => i.handoff?.from.sessionId === session.sessionId)
  const spaces = spacesOf(lists, session)
  const worktree = findSession(lists, session)?.worktreeId
  const place = worktree ? findWorktree(lists, session.hostId, worktree) : undefined
  const asks = talk.items
    .filter(isPendingAsk)
    .map((i) => `${i.id}/${i.revision}`)
    .join(' ')
  // Ignore presses right after the next question arrives in the same place.
  useLayoutEffect(() => gate.changed(), [asks])
  return (
    <Screen
      {...head}
      fill
      footer={
        <>
          {worktree && talk.phase === 'live' && !whoIs(lists, session).assistant && (
            <Button
              label={t('delegation.title')}
              onPress={() => router.push({ pathname: '/admin', params: session })}
            />
          )}
          {spaces.length > 0 && <SpaceStrip spaces={spaces} />}
          {worktree &&
            talk.phase === 'live' &&
            talk.items.some((i) => i.text && (i.kind === 'assistant' || i.kind === 'user')) && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SIZES['space.2'] }}>
                <Button
                  label={t('talk.handoff')}
                  disabled={
                    loading ||
                    original ||
                    talk.working ||
                    !!talk.sending ||
                    !!talk.reason ||
                    !!talk.queue?.messages.length ||
                    whoIs(lists, session).assistant
                  }
                  onPress={() => {
                    setLoading(true)
                    void live
                      .loadHandoff(session)
                      .then(
                        () =>
                          router.push({
                            pathname: '/new',
                            params: { host: session.hostId, source: session.sessionId, worktree },
                          }),
                        () => Alert.alert(t('control.changed')),
                      )
                      .finally(() => setLoading(false))
                  }}
                />
                {place && (
                  <Button
                    label={t('talk.fork')}
                    onPress={() =>
                      router.push({
                        pathname: '/new-worktree',
                        params: {
                          host: session.hostId,
                          repo: place.repo.id,
                          source: session.sessionId,
                          branch: place.worktree.branch,
                        },
                      })
                    }
                  />
                )}
              </View>
            )}
          {original ? <Text>{t('control.readonly')}</Text> : <Composer session={session} talk={talk} reply={reply} />}
        </>
      }
    >
      <TalkList quote={original ? undefined : reply[1]} turnId={turnId} session={session} talk={talk} />
    </Screen>
  )
}
