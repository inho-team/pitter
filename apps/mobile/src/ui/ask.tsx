import { haptics } from './haptics'
import {
  ANSWER_MAX_BYTES,
  answersReady,
  answerText,
  emptyDraft,
  isInstant,
  isPendingAsk,
  pickOption,
  toAnswers,
  typeAnswer,
  type AgentItem,
  type AgentQuestion,
  type AnswerDraft,
} from '@pitter/protocol'
import { router, useFocusEffect } from 'expo-router'
import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { Keyboard, Pressable, View } from 'react-native'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import { unlock } from '../state/admin'
import { useDraft } from '../state/device-drafts'
import type { ReplyOutcome } from '../state/live'
import { gate } from '../state/press'
import type { SessionRef } from '../state/views'
import { Field, Mark } from './field'
import { Pre } from './markdown'
import { Button } from './parts'
import { Text, useColors, useLargeText } from './theme'
import { SIZES } from './tokens'

type Outcome = ReplyOutcome | 'sending' | 'tooLong'
type Props = {
  session: SessionRef
  item: AgentItem
  /** Inside an activity row. Buttons sit side by side. */
  reply?: Pick<import('../state/live').Live, 'approve' | 'answer'>
  inline?: boolean
}

/** 질문이나 승인 하나(DESIGN.md answer-actions). 풀렸는지는 컴퓨터가 보낸 상태로만 안다. */
export function AskCard(p: Props) {
  const { item } = p
  // 내용이 바뀌면 고르던 답과 보낸 결과를 버린다.
  const key = `${item.id}/${item.revision}`
  if (item.approval) return <Approval key={key} {...p} approval={item.approval} />
  if (item.ask) return <Questions key={key} {...p} ask={item.ask} />
  return null
}

function useAnswer(item: AgentItem) {
  const offline = useConnection().phase.kind !== 'connected'
  const [outcome, setOutcome] = useState<Outcome>()
  // Back from the unlock screen, the request to unlock no longer applies.
  useFocusEffect(
    useCallback(() => {
      if (unlock.token()) setOutcome((was) => (was === 'locked' ? undefined : was))
    }, []),
  )
  const pending = isPendingAsk(item)
  const busy = outcome === 'sending' || outcome === 'sent' || outcome === 'gone'
  /** 두 번째 누름과 화면이 바뀐 직후의 누름은 버린다. */
  const send = (ask: () => Promise<ReplyOutcome>) => {
    if (busy || offline || !gate.tap()) return
    setOutcome('sending')
    haptics.select()
    void ask().then((result) => {
      setOutcome(result)
      if (result === 'sent') haptics.success()
      else haptics.error()
    })
  }
  return { pending, busy, offline, outcome, setOutcome, send }
}

function Result({ outcome, offline }: { outcome: Outcome | undefined; offline: boolean }) {
  if (outcome === 'sent')
    return (
      <Text kind="support" color="muted" accessibilityLiveRegion="polite">
        {t('ask.sent')}
      </Text>
    )
  if (outcome && outcome !== 'sending')
    return (
      <View style={{ gap: SIZES['space.2'] }}>
        <Text kind="support" color="need" accessibilityRole="alert" accessibilityLiveRegion="assertive">
          {t(`ask.${outcome}`)}
        </Text>
        {outcome === 'locked' && <Button label={t('admin.unlock')} onPress={() => router.push('/admin')} />}
      </View>
    )
  return offline ? (
    <Text kind="support" color="muted">
      {t('ask.offline')}
    </Text>
  ) : null
}

const isAllow = (intent: string) => /allow|accept|approve|yes/i.test(intent)

/** Why the bot needs this, in the words it gave. */
function Why({ approval }: { approval: NonNullable<AgentItem['approval']> }) {
  const lines = [
    approval.description,
    approval.reason && t('ask.reason', { text: approval.reason }),
    approval.requiredPath && t('ask.path', { path: approval.requiredPath }),
  ].filter((x) => !!x)
  return lines.map((x) => (
    <Text key={x} kind="support" color="muted">
      {x}
    </Text>
  ))
}

function Approval({
  session,
  item,
  approval,
  reply,
  inline = false,
}: Props & { approval: NonNullable<AgentItem['approval']> }) {
  const { live, lists } = useConnection()
  const request = lists.approvals?.find(
    ({ session: s }) =>
      s &&
      s.hostId === session.hostId &&
      s.sessionId === session.sessionId &&
      s.itemId === item.id &&
      s.revision === item.revision,
  )
  const large = useLargeText()
  const a = useAnswer(item)
  const [chosen, setChosen] = useState<string>()
  const first = approval.options.find((o) => isAllow(o.intent))?.id
  if (request)
    return request.state === 'pending' ? (
      <Button
        label={t('approval.review')}
        onPress={() => router.push({ pathname: '/approval/[id]', params: { id: request.id } })}
      />
    ) : (
      <Text>{t(`approval.${request.state}`)}</Text>
    )
  const row = inline && !large
  return (
    <View style={{ gap: SIZES['space.3'] }}>
      <Text kind={inline ? 'body' : 'row-title'} color="strong">
        {approval.title}
      </Text>
      <Why approval={approval} />
      {approval.detail && <Pre wrap>{approval.detail}</Pre>}
      {a.pending ? (
        <View
          style={{ flexDirection: row ? 'row' : 'column', flexWrap: row ? 'wrap' : 'nowrap', gap: SIZES['space.2'] }}
        >
          {approval.options.map((o) => (
            <View key={o.id} style={row ? { flexGrow: 1 } : undefined}>
              <Button
                label={o.label}
                kind={o.id === first ? 'primary' : 'secondary'}
                busy={a.outcome === 'sending' && chosen === o.id}
                disabled={a.offline || a.busy}
                onPress={() =>
                  a.send(() => {
                    setChosen(o.id)
                    return (reply ?? live).approve(session, item, o.id)
                  })
                }
              />
            </View>
          ))}
        </View>
      ) : (
        <Text kind="support" color="muted">
          {t('ask.answered', {
            option: approval.options.find((o) => o.id === approval.selected)?.label ?? approval.selected ?? '',
          })}
        </Text>
      )}
      {a.pending && <Result outcome={a.outcome} offline={a.offline} />}
    </View>
  )
}

function readDrafts(questions: AgentQuestion[], saved: string): Record<string, AnswerDraft> {
  let old: Record<string, AnswerDraft> = {}
  try {
    old = JSON.parse(saved || '{}') as Record<string, AnswerDraft>
  } catch {
    // 읽지 못하면 빈 답에서 시작한다.
  }
  return Object.fromEntries(questions.map((q) => [q.id, old[q.id] ?? emptyDraft(q)]))
}

export const RevealAnswer = createContext<((id: string) => void) | undefined>(undefined)

function useAnswerFocus(id: string) {
  const reveal = useContext(RevealAnswer)
  const [editing, setEditing] = useState(false)
  useEffect(() => {
    if (!editing || !reveal) return
    const listener = Keyboard.addListener('keyboardDidShow', () => reveal(id))
    return () => listener.remove()
  }, [editing, id, reveal])
  return {
    onFocus: () => setEditing(true),
    onBlur: () => setEditing(false),
    onChange: () => reveal?.(id),
  }
}

function Questions({ session, item, ask, reply, inline = false }: Props & { ask: NonNullable<AgentItem['ask']> }) {
  const { live } = useConnection()
  const a = useAnswer(item)
  const [saved, save] = useDraft(`ask/${session.hostId}/${session.sessionId}/${item.id}/${item.revision}`)
  const focus = useAnswerFocus(item.id)
  const drafts = readDrafts(ask.questions, saved)
  const put = (q: AgentQuestion, d: AnswerDraft) => save(JSON.stringify({ ...drafts, [q.id]: d }))
  // The compact row answers on press. The full card always asks for a separate send, so a stray touch cannot answer.
  const instant = inline && isInstant(ask.questions)
  const large = useLargeText()
  const [chosen, setChosen] = useState<string>()
  const locked = a.busy || a.offline
  const submit = (from: Record<string, AnswerDraft>) => {
    const answers = toAnswers(ask.questions, from)
    if (answers.some((x) => new TextEncoder().encode(x.other ?? '').length > ANSWER_MAX_BYTES))
      return a.setOutcome('tooLong')
    a.send(() =>
      (reply ?? live).answer(session, item, answers).then((got) => {
        if (got === 'sent') save('')
        return got
      }),
    )
  }
  const pick = (q: AgentQuestion, id: string) => {
    if (!gate.open()) return
    const d = pickOption(q, drafts[q.id]!, id)
    // 누르면 바로 답이 되는 질문은 고른 것을 남기지 않는다. 보내지 못한 답이 답한 것처럼 보인다.
    if (!instant) {
      put(q, d)
      haptics.select()
      return
    }
    setChosen(id)
    submit({ [q.id]: d })
  }
  return (
    <View style={{ gap: SIZES['space.4'] }}>
      {ask.questions.map((q) => (
        <View key={q.id} style={{ gap: SIZES['space.2'] }}>
          {q.header && (
            <Text kind="caption" color="muted">
              {q.header}
            </Text>
          )}
          <Text kind={inline ? 'body' : 'row-title'} color="strong">
            {q.text}
          </Text>
          {a.pending ? (
            <>
              {q.multi && (
                <Text kind="support" color="muted">
                  {t('ask.multi')}
                </Text>
              )}
              <View
                style={{
                  flexDirection: inline && !large && q.options.length === 2 ? 'row' : 'column',
                  gap: SIZES['space.2'],
                }}
              >
                {q.options.map((o) => (
                  <Option
                    key={o.id}
                    option={o}
                    multi={q.multi}
                    chip={instant}
                    on={instant ? a.outcome === 'sending' && chosen === o.id : drafts[q.id]!.picked.includes(o.id)}
                    disabled={locked}
                    onPress={() => pick(q, o.id)}
                  />
                ))}
              </View>
              {q.free && (
                <Field
                  {...(q === ask.questions.at(-1) ? focus : {})}
                  label={t('ask.other')}
                  placeholder={q.free.placeholder}
                  value={drafts[q.id]!.typed}
                  editable={!a.busy}
                  multiline={q.free.multiline}
                  onChangeText={(v) => put(q, typeAnswer(q, drafts[q.id]!, v))}
                />
              )}
            </>
          ) : (
            ask.state === 'resolved' && (
              <Text kind="support" color="muted">
                {t('ask.answered', { option: answerText(q, ask.answers) || t('ask.skipped') })}
              </Text>
            )
          )}
        </View>
      ))}
      {ask.state === 'cancelled' && (
        <Text kind="support" color="muted">
          {t('ask.cancelled')}
        </Text>
      )}
      {a.pending && !instant && (
        <Button
          kind={inline ? 'secondary' : 'primary'}
          label={t('ask.send')}
          busy={a.outcome === 'sending'}
          disabled={locked || !answersReady(ask.questions, drafts)}
          onPress={() => submit(drafts)}
        />
      )}
      {a.pending && <Result outcome={a.outcome} offline={a.offline} />}
    </View>
  )
}

function Option({
  option,
  multi,
  chip,
  on,
  disabled,
  onPress,
}: {
  option: AgentQuestion['options'][number]
  multi: boolean
  /** A choice that answers on press. Has no selected mark and shares the row width. */
  chip: boolean
  on: boolean
  disabled: boolean
  onPress(): void
}) {
  const colors = useColors()
  return (
    <Pressable
      accessibilityRole={chip ? 'button' : multi ? 'checkbox' : 'radio'}
      accessibilityState={chip ? { busy: on, disabled } : { checked: on, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        ...(chip ? { flexGrow: 1, flexShrink: 1, flexBasis: 'auto' as const } : {}),
        minHeight: SIZES['size.touch'],
        flexDirection: 'row',
        gap: SIZES['space.3'],
        paddingVertical: SIZES['space.2'],
        paddingHorizontal: SIZES['space.3'],
        borderRadius: SIZES['radius.control'],
        borderWidth: 1,
        alignItems: option.description || option.preview ? 'flex-start' : 'center',
        borderColor: on ? colors.accentText : colors.lineControl,
        backgroundColor: pressed || on ? colors.control : colors.card,
        opacity: disabled && !on ? 0.45 : 1,
      })}
    >
      {!chip && <Mark on={on} square={multi} />}
      <View style={{ flex: 1, gap: 2 }}>
        <Text kind={chip ? 'section' : 'body'} color={on ? 'accentText' : 'strong'}>
          {option.label}
        </Text>
        {option.description && (
          <Text kind="support" color="muted">
            {option.description}
          </Text>
        )}
        {option.preview && <Pre>{option.preview}</Pre>}
      </View>
    </Pressable>
  )
}
