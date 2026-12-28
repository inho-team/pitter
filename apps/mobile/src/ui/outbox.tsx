import { textBudget } from '@pitter/protocol'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { ScrollView, TextInput, View } from 'react-native'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import { refKey } from '../state/live'
import { Full, type Letter } from '../state/outbox'
import type { SessionRef } from '../state/views'
import { useGo } from './columns'
import { Button, sessionHref } from './parts'
import { PendingActions } from './pending-actions'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'
import { Progress } from './uploads'

export function useLetters(session?: SessionRef) {
  const { outbox } = useConnection()
  const list = useSyncExternalStore(outbox.subscribe, () => outbox.list)
  return session ? list.filter((m) => refKey(m) === refKey(session)) : list
}

// Keep closed chats reachable after they disappear from the server's list.
export function OutboxLinks() {
  const list = useLetters()
  const go = useGo()
  const chats = new Map(list.map((m) => [refKey(m), m]))
  return (
    <>
      {[...chats.values()].map((m) => (
        <Button
          key={m.clientId}
          label={t('outbox.open', { name: (m.text || m.files[0]?.name || m.sessionId).slice(0, 36) })}
          onPress={() => go(sessionHref(m))}
        />
      ))}
    </>
  )
}

export function OutboxList({ letters, ready }: { letters: Letter[]; ready: boolean }) {
  const { outbox } = useConnection()
  const colors = useColors()
  const [edit, setEdit] = useState<{ id: string; text: string }>()
  const [failed, setFailed] = useState(false)
  useEffect(() => () => outbox.hold(), [outbox])
  const change = (id: string, action: 'delete' | 'edit' | 'retry') => {
    try {
      outbox.change(id, action, edit?.text)
      setFailed(false)
      if (id === edit?.id) setEdit(undefined)
    } catch {
      setFailed(true)
    }
  }
  if (!letters.length && !outbox.problem) return null
  return (
    <ScrollView style={{ maxHeight: 200, flexGrow: 0 }} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
      {(failed || outbox.problem) && (
        <Text color="need" accessibilityRole="alert">
          {t('outbox.storage')}
        </Text>
      )}
      <Text kind="support">{t(ready ? 'outbox.count' : 'outbox.offline', { n: letters.length })}</Text>
      {letters.map((m, index) => {
        const text = [m.text, ...m.files.map((f) => f.name)].filter(Boolean).join(' · ')
        const id = m.clientId
        const busy = outbox.progress?.id === id
        const mine = edit?.id === id ? edit : undefined
        return (
          <View key={id} style={{ gap: SIZES['space.1'] }}>
            <Text kind="caption" color={busy || m.state === 'waiting' ? 'muted' : 'need'}>
              {t(busy ? 'outbox.sending' : `outbox.${m.state}`)}
            </Text>
            {busy && m.files.length > 0 && <Progress label={t('outbox.sending')} ratio={outbox.progress!.ratio} />}
            {mine ? (
              <TextInput
                accessibilityLabel={t('talk.editLabel')}
                multiline
                textBreakStrategy="simple"
                value={mine.text}
                onChangeText={(text) => setEdit({ id, text })}
                style={{ color: colors.strong, maxHeight: 100, minHeight: SIZES['size.touch'] }}
              />
            ) : (
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Text kind="support" numberOfLines={1} style={{ flex: 1 }}>
                  {text}
                </Text>
                {!busy && (
                  <PendingActions
                    index={index}
                    text={text}
                    retry={m.state !== 'waiting' && m.state !== 'closed' ? () => change(id, 'retry') : undefined}
                    edit={
                      !edit && m.state !== 'unknown' && m.state !== 'closed'
                        ? () => {
                            outbox.hold(id)
                            setEdit({ id, text: m.text })
                          }
                        : undefined
                    }
                    remove={() => change(id, 'delete')}
                  />
                )}
              </View>
            )}
            {!busy && mine && (
              <View style={{ flexDirection: 'row', gap: SIZES['space.2'] }}>
                <Button
                  label={t('talk.save')}
                  disabled={(!mine.text.trim() && !m.files.length) || textBudget(mine.text).over}
                  onPress={() => change(id, 'edit')}
                />
                <Button
                  label={t('talk.cancel')}
                  onPress={() => {
                    outbox.hold()
                    setEdit(undefined)
                  }}
                />
              </View>
            )}
          </View>
        )
      })}
    </ScrollView>
  )
}

export const saveError = (e: unknown) => t(e instanceof Full ? 'outbox.full' : 'outbox.storage')
