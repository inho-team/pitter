import { reviewDraft, handoffContext, handoffStrategies, quickPromptFits, type HandoffStrategy } from '@pitter/protocol'
import { useLocalSearchParams } from 'expo-router'
import { useMemo, useState } from 'react'
import { View } from 'react-native'
import { useConnection } from '../connection/provider'
import { lang, t } from '../i18n'
import { useDraft } from '../state/device-drafts'
import type { Plan } from '../state/delegate'
import { Button } from './parts'
import { Choice } from './field'
import { Text } from './theme'
export function useNewDraft(busy: boolean, review: import('../state/live').Live['reviewTarget']) {
  const { host, source, worktree } = useLocalSearchParams<{ host?: string; source?: string; worktree?: string }>()
  const { live, lists } = useConnection()
  const standard = useDraft('new')
  // Keep the preview in memory and leave an unrelated new-task draft untouched.
  const [snapshot] = useState(() => (host && source ? live.talk({ hostId: host, sessionId: source }) : undefined))
  const [strategy, setStrategy] = useState<HandoffStrategy>('budgeted')
  const [expanded, setExpanded] = useState(false)
  const { text: original, ...info } = useMemo(
    () => handoffContext(snapshot?.items ?? [], strategy === 'full' ? 256 * 1024 : 36000, strategy),
    [snapshot, strategy],
  )
  const [preview] = useState(() =>
    review
      ? reviewDraft(
          'status' in review ? review.id : (review.model ?? ''),
          lists.maintenance?.folders ?? [],
          lang === 'ko',
          'lines' in review,
        )
      : undefined,
  )
  const [text, setText] = useState(preview ?? original)
  if (preview !== undefined)
    return [
      text,
      setText,
      <Button
        key="restore"
        label={t('talk.restore')}
        disabled={busy || text === preview}
        onPress={() => setText(preview)}
      />,
      undefined,
      (_plan: Plan) => undefined,
    ] as const
  if (!source) return [...standard, null, undefined, (_plan: Plan) => undefined] as const
  return [
    text,
    setText,
    <View key="handoff">
      {handoffStrategies.map((key) => (
        <Choice
          key={key}
          label={t(`control.${key}`)}
          disabled={busy}
          on={key === strategy}
          onPress={() => {
            setStrategy(key)
            setText(handoffContext(snapshot?.items ?? [], key === 'full' ? 256 * 1024 : 36000, key).text)
          }}
        />
      ))}
      <Button label={t('control.budget', { count: text.length })} onPress={() => setExpanded(!expanded)} />
      {expanded && (
        <Text>
          {t('control.omitted', info.omitted)} · {t('control.private')}
        </Text>
      )}
      <Button label={t('talk.restore')} disabled={busy || text === original} onPress={() => setText(original)} />
    </View>,
    { sessionId: source, ...info, edited: text !== original },
    (plan: Plan) =>
      !snapshot ||
      !host ||
      snapshot !== live.talk({ hostId: host, sessionId: source }) ||
      snapshot.phase !== 'live' ||
      snapshot.working ||
      snapshot.older ||
      !quickPromptFits(text) ||
      plan.kind !== 'create' ||
      plan.hostId !== host ||
      plan.worktreeId !== worktree
        ? t('control.changed')
        : undefined,
  ] as const
}
