import { MuteButton } from '../../../src/ui/mute-button'
import { useViewing } from '../../../src/ui/use-viewing'
import { isPendingAsk, isRetiredAgent } from '@pitter/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { useLayoutEffect, useState } from 'react'
import { Alert, View } from 'react-native'
import { useConnection, useTalk } from '../../../src/connection/provider'
import { t } from '../../../src/i18n'
import { gate } from '../../../src/state/press'
import { controlsOf } from '../../../src/state/control'
import { spacesOf } from '../../../src/state/spaces'
import { findWorktree, findSession, sessionStatus, whoIs, type SessionRef } from '../../../src/state/views'
import { assistantName } from '../../../src/ui/names'
import { handoffBlockedByAsk } from '../../../src/state/talk'
import { ControlStrip } from '../../../src/ui/control'
import { Sheet } from '../../../src/ui/sheet'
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
    chat: true,
    subtitle: [who.host, who.branch].filter(Boolean).join(' · '),
    action: s && <StatusLabel status={sessionStatus(lists, s)} />,
  }
  const terminalId = s?.terminalId
  if (s && terminalId !== undefined)
    return (
      <Screen
        {...head}
        subtitle={[head.subtitle, s.model ?? s.agent].filter(Boolean).join(' · ')}
        action={
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            {head.action}
            <MuteButton scope="session" hostId={host} id={id} />
          </View>
        }
      >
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
  const { lists } = useConnection()
  const [menu, setMenu] = useState(false)
  const current = findSession(lists, session)
  const [loading, setLoading] = useState(false)
  const retired = isRetiredAgent(current?.agent ?? '')
  const original = retired || talk.items.some((i) => i.handoff?.from.sessionId === session.sessionId)
  const spaces = spacesOf(lists, session)
  const controls = controlsOf(lists, session)
  const asks = talk.items
    .filter(isPendingAsk)
    .map((i) => `${i.id}/${i.revision}`)
    .join(' ')
  // Ignore presses right after the next question arrives in the same place.
  useLayoutEffect(() => gate.changed(), [asks])
  return (
    <Screen
      {...head}
      action={
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: SIZES['space.1'] }}>
          {head.action}
          {current && !retired && <IconButton name="more" label={t('talk.more')} onPress={() => setMenu(true)} />}
        </View>
      }
      fill
      footer={
        <>
          {controls.length > 0 && <ControlStrip items={controls} />}
          {spaces.length > 0 && <SpaceStrip spaces={spaces} />}
          {original ? (
            <Text>{retired ? t('talk.retired') : t('control.readonly')}</Text>
          ) : (
            <Composer session={session} talk={talk} reply={reply} />
          )}
        </>
      }
    >
      {menu && current && (
        <Sheet visible title={t('talk.more')} onClose={() => setMenu(false)} detents={['content-fit', 'large']}>
          <View>
            <Text kind="row-title" color="strong">
              {head.title}
            </Text>
            <Text kind="support" color="muted">
              {[head.subtitle, current.model ?? current.agent].filter(Boolean).join(' · ')}
            </Text>
          </View>
          <MuteButton scope="session" hostId={session.hostId} id={session.sessionId} labeled />
          <Button
            label={t('options.open')}
            onPress={() => {
              setMenu(false)
              openOptions(session)
            }}
          />
          <SessionActions
            session={session}
            talk={talk}
            original={original}
            close={() => setMenu(false)}
            loading={loading}
            setLoading={setLoading}
          />
        </Sheet>
      )}
      <TalkList quote={original ? undefined : reply[1]} turnId={turnId} session={session} talk={talk} />
    </Screen>
  )
}

function SessionActions({
  session,
  talk,
  original,
  close,
  loading,
  setLoading,
}: {
  session: SessionRef
  talk: ReturnType<typeof useTalk>
  original: boolean
  close(): void
  loading: boolean
  setLoading(value: boolean): void
}) {
  const { live, lists } = useConnection()
  const worktree = findSession(lists, session)?.worktreeId
  if (!worktree || talk.phase !== 'live') return null
  const place = findWorktree(lists, session.hostId, worktree)
  const assistant = whoIs(lists, session).assistant
  const pending = handoffBlockedByAsk(talk.items)
  return (
    <>
      {!assistant && (
        <Button
          label={t('delegation.title')}
          onPress={() => {
            close()
            router.push({ pathname: '/admin', params: session })
          }}
        />
      )}
      {talk.items.some((i) => i.text && (i.kind === 'assistant' || i.kind === 'user')) && (
        <View style={{ gap: SIZES['space.2'] }}>
          <Button
            label={t('talk.handoff')}
            disabled={
              pending ||
              loading ||
              original ||
              talk.working ||
              !!talk.sending ||
              !!talk.reason ||
              !!talk.queue?.messages.length ||
              assistant
            }
            onPress={() => {
              close()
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
          {pending && (
            <Text kind="support" color="muted" accessibilityLiveRegion="polite">
              {t('talk.handoffPending')}
            </Text>
          )}
          {place && (
            <Button
              label={t('talk.fork')}
              onPress={() => {
                close()
                router.push({
                  pathname: '/new-worktree',
                  params: {
                    host: session.hostId,
                    repo: place.repo.id,
                    source: session.sessionId,
                    branch: place.worktree.branch,
                  },
                })
              }}
            />
          )}
        </View>
      )}
    </>
  )
}
