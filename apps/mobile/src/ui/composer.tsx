import { useEdge } from './columns'
import { Delivery, RoundButton } from './composer-controls'
import { callTargets, type QueueAction } from '@pitter/protocol'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useAskDanger } from './ask-danger'
import { TextInput, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import { drafts, useDraft } from '../state/device-drafts'
import { LiveError, type Talk } from '../state/live'
import { newId } from '../state/rooms'
import { gate } from '../state/press'
import { Queue, type QueueOutcome } from './message-queue'
import { whoIs, findSession, type SessionRef } from '../state/views'
import { OutboxList, saveError, useLetters } from './outbox'
import { useMessageFiles } from './text-paste'
import { UploadFailed } from './attach'
import { Button } from './parts'
import { useSuggest } from './suggest'
import { Text, useColors } from './theme'
import { ELEVATION, ROUND_CONTROL, SIZES } from './tokens'
import { haptics } from './haptics'
import { useKeyboardOpen } from './use-keyboard'

const TALK_INPUT_LINE = 22
const TALK_INPUT_MAX_LINES = 7
const TALK_INPUT_PADDING = (ROUND_CONTROL.shape.height - TALK_INPUT_LINE) / 2

export const talkDraft = (s: SessionRef) => `talk/${s.hostId}/${s.sessionId}`
export const quoteDraft = (s: SessionRef) => `quote/${talkDraft(s)}`

/** Why the computer refused. Kept apart from requests whose outcome is unknown. */
export function whyFailed(e: unknown, unknown: string, failed: (detail: string) => string): string {
  if (!(e instanceof LiveError)) throw e
  if (e.code === 'outcome_unknown') return unknown
  return failed(e.code === 'offline' ? '' : e.daemon ? t(`daemon.fail.${e.daemon}`) : e.message).trim()
}

function useStop(session: SessionRef, talk: Talk, ready: boolean, setProblem: (problem?: string) => void) {
  const { live, lists } = useConnection()
  const [stopping, setStopping] = useState<string>()
  const [seconds, setSeconds] = useState(0)
  const [notice, setNotice] = useState<string>()
  const danger = useAskDanger()
  useEffect(() => {
    if (!talk.stopping) return
    const start = Date.now() - talk.stopping.elapsed
    const tick = () => setSeconds(Math.floor((Date.now() - start) / 1000))
    tick()
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [talk.stopping])
  function stop(id?: string) {
    const key = id ?? 'stop'
    setStopping(key)
    if (id) haptics.warning()
    else haptics.select()
    setProblem(undefined)
    setNotice(undefined)
    void live
      .stop(session, id, talk.turnId)
      .then(
        () => setNotice(t(id ? 'control.closed' : 'control.accepted')),
        (e: unknown) => {
          setProblem(whyFailed(e, t('talk.unknown'), (detail) => detail))
          haptics.error()
        },
      )
      .finally(() => setStopping((current) => (current === key ? undefined : current)))
  }
  const force = talk.stopping?.force && !whoIs(lists, session).assistant ? talk.stopping.id : undefined
  return {
    clear: () => setNotice(undefined),
    status: (
      <>
        {talk.reason === 'forced' ? <Text>{t('control.closed')}</Text> : notice && <Text>{notice}</Text>}
        {force && (
          <Button
            label={t('control.force')}
            disabled={!ready || stopping === force}
            onPress={() =>
              danger.ask({
                title: t('control.confirm'),
                cancel: t('talk.cancel'),
                confirm: t('control.force'),
                run: () => stop(force),
              })
            }
          />
        )}
        {danger.sheet}
      </>
    ),
    button: {
      label: stopping || talk.stopping ? t('control.stopping', { seconds }) : t('talk.stop'),
      disabled: !ready,
      busy: !!stopping || !!talk.stopping,
      onPress: () => {
        if (ready && !stopping && !talk.stopping && gate.tap()) stop()
      },
    },
  }
}

function AttachmentButtons({ files, sending }: { files: ReturnType<typeof useMessageFiles>; sending: boolean }) {
  return (
    <View style={{ flexDirection: 'row', gap: 2 * ROUND_CONTROL.inset, padding: ROUND_CONTROL.inset }}>
      <RoundButton
        icon="picture"
        label={t('attach.photos')}
        disabled={files.busy || sending}
        onPress={files.addPhotos}
      />
      <RoundButton icon="file" label={t('attach.files')} disabled={files.busy || sending} onPress={files.addFiles} />
    </View>
  )
}

function QuotePreview({ reply, sending }: { reply: ReturnType<typeof useDraft> | undefined; sending: boolean }) {
  if (!reply?.[0]) return null
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <Text kind="support" color="muted" numberOfLines={2} style={{ flex: 1 }}>
        {reply[0]}
      </Text>
      <Button label={t('talk.removeQuote')} disabled={sending} onPress={() => reply[1]('')} />
    </View>
  )
}

/** The field for writing a message (composer in DESIGN.md). While the agent works and the field is empty, send turns into stop. */
export function Composer({
  session,
  talk,
  reply,
}: {
  session: SessionRef
  talk: Talk
  reply?: ReturnType<typeof useDraft>
}) {
  const [focused, focus] = useState(false)
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const edge = useEdge()
  const keyboard = useKeyboardOpen()
  const { fontScale = 1 } = useWindowDimensions()
  const { live, lists, phase, outbox } = useConnection()
  const letters = useLetters(session)
  const [text, setText] = useDraft(talkDraft(session))
  const [sending, setSending] = useState(false)
  const [problem, setProblem] = useState<string>()
  const ready = phase.kind === 'connected' && talk.phase === 'live'
  const files = useMessageFiles(text, setText, sending)
  const retry = useRef<{ text: string; files: typeof files.picked; id: string } | undefined>(undefined)
  const [adding, setAdding] = useState(false)
  const suggest = useSuggest({
    text,
    onText: setText,
    people: callTargets(lists.teams ?? { teams: [], members: [] }),
    codex: findSession(lists, session)?.agent === 'codex',
    disabled: !ready || sending,
    load: { from: `${session.hostId}/${session.sessionId}`, read: () => live.commands(session) },
  })
  const empty = !text.trim() && !files.picked.length
  const stops = !!talk.sending || !!talk.stopping || (talk.working && empty && !sending)
  const control = useStop(session, talk, ready, setProblem)
  // Ignore presses right after send turned into stop, or after the keyboard moved the button.
  useLayoutEffect(() => gate.changed(), [stops, keyboard])

  const send = async () => {
    const said = [reply?.[0], text.trim()].filter(Boolean).join('\n\n')
    function clearDraft() {
      setText('')
      // A different quote may have been selected while attachments were uploading.
      if (reply && drafts.get(quoteDraft(session)) === reply[0]) reply[1]('')
      files.clear()
    }
    if (empty || files.blocked || sending || !gate.tap()) return
    control.clear()
    setSending(true)
    haptics.select()
    setProblem(undefined)
    setAdding(false)
    const generation = outbox.generation
    const last = retry.current
    const id = last?.text === said && last.files === files.picked ? last.id : newId()
    const enqueue = () => {
      try {
        outbox.add(session, said, files.picked, id)
        retry.current = undefined
        clearDraft()
        drafts.save()
        haptics.success()
      } catch (e) {
        setProblem(saveError(e))
        haptics.error()
      }
    }
    try {
      if (!ready || letters.length) return enqueue()
      // Files are handed over anew on every send. The computer drops them after one use.
      const ids = await files.upload()
      if (generation !== outbox.generation) return
      retry.current = { text: said, files: files.picked, id }
      await live.say(session, said, ids, id)
      if (generation !== outbox.generation) return
      retry.current = undefined
      clearDraft()
      haptics.success()
    } catch (e) {
      if (generation !== outbox.generation) return
      if ((e instanceof LiveError && e.code === 'offline') || (e instanceof UploadFailed && live.online === false))
        return enqueue()
      haptics.error()
      // If the outcome is unknown, keep the text and files, and let the person decide whether to send again.
      if (e instanceof UploadFailed) setProblem(e.message)
      else setProblem(whyFailed(e, t('talk.unknown'), (detail) => t('talk.failed', { detail })))
    } finally {
      setSending(false)
    }
  }
  const change = async (action: QueueAction): Promise<QueueOutcome> => {
    if (!gate.tap()) return 'failed'
    setProblem(undefined)
    try {
      await live.queue(session, action)
      return 'done'
    } catch (e) {
      const code = e instanceof LiveError ? e.code : undefined
      if (code === 'request_gone') {
        setProblem(t('talk.gone'))
        return 'gone'
      }
      if (code === 'conflict') setProblem(t(action.op === 'move' ? 'talk.moveChanged' : 'talk.editChanged'))
      else setProblem(whyFailed(e, t('talk.unknown'), (detail) => t('talk.failed', { detail })))
      return 'failed'
    }
  }
  // A message that was delivered while being edited moves to the field below so it can be sent again.
  const orphan = (said: string) => {
    setText([text.trim(), said].filter(Boolean).join('\n\n'))
    setProblem(t('talk.orphan'))
  }

  return (
    <View
      style={{
        paddingTop: SIZES['space.2'],
        paddingBottom: Math.max(keyboard ? 0 : insets.bottom, SIZES['space.2']),
        paddingLeft: edge + insets.left,
        paddingRight: edge + insets.right,
      }}
    >
      <View style={{ width: '100%', maxWidth: SIZES['size.column'], alignSelf: 'center', gap: SIZES['space.2'] }}>
        <OutboxList letters={letters} ready={ready} />
        {talk.queue && <Queue queue={talk.queue} disabled={!ready} onChange={change} onOrphan={orphan} />}
        {control.status}
        {problem && (
          <Text kind="support" color="need" accessibilityRole="alert" accessibilityLiveRegion="assertive">
            {problem}
          </Text>
        )}
        {!ready && phase.kind !== 'connected' && (
          <Text kind="support" color="muted">
            {t('talk.offline')}
          </Text>
        )}
        <QuotePreview reply={reply} sending={sending} />
        <View
          style={{
            borderRadius: SIZES['radius.floating'],
            borderWidth: 1,
            borderColor: focused ? colors.accentText : colors.lineControl,
            backgroundColor: colors.raised,
            boxShadow: ELEVATION.floating,
          }}
        >
          {files.list}
          {adding && <AttachmentButtons files={files} sending={sending} />}
          {suggest.list}
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: ROUND_CONTROL.inset }}>
            <View style={{ padding: ROUND_CONTROL.inset }}>
              <RoundButton
                icon="plus"
                label={t('attach.open')}
                selected={adding}
                disabled={sending}
                onPress={() => {
                  setAdding(!adding)
                  haptics.select()
                }}
              />
            </View>
            <TextInput
              onFocus={() => focus(true)}
              onBlur={() => focus(false)}
              cursorColor={colors.accentText}
              underlineColorAndroid="transparent"
              accessibilityLabel={t('talk.placeholder')}
              placeholder={t('talk.placeholder')}
              placeholderTextColor={colors.muted}
              multiline
              textBreakStrategy="simple"
              value={text}
              editable={!sending}
              {...files.input(suggest.input)}
              style={{
                flex: 1,
                minHeight: ROUND_CONTROL.shape.height,
                maxHeight: Math.ceil(TALK_INPUT_LINE * fontScale) * TALK_INPUT_MAX_LINES + 2 * TALK_INPUT_PADDING,
                marginVertical: ROUND_CONTROL.inset,
                paddingVertical: TALK_INPUT_PADDING,
                textAlignVertical: 'top',
                paddingHorizontal: 0,
                borderWidth: 0,
                backgroundColor: 'transparent',
                lineHeight: TALK_INPUT_LINE,
                color: colors.strong,
                fontSize: 16,
              }}
            />
            <Delivery
              stops={stops}
              stop={control.button}
              working={talk.working}
              send={{
                label: t('talk.send'),
                busy: sending,
                disabled: empty || files.blocked,
                onPress: () => void send(),
              }}
            />
          </View>
        </View>
      </View>
    </View>
  )
}
