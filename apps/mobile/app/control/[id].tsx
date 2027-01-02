import { Redirect, router, useLocalSearchParams } from 'expo-router'
import { useLayoutEffect, useRef, useState } from 'react'
import { AppState, View } from 'react-native'
import { RequestFailed } from '../../src/connection/api'
import { appControl } from '../../src/connection/app-control'
import { useConnection } from '../../src/connection/provider'
import { t } from '../../src/i18n'
import { findControl } from '../../src/state/control'
import { gate } from '../../src/state/press'
import { LockedDoor } from '../../src/ui/app-lock'
import { controlFacts, controlTitle } from '../../src/ui/control'
import { Button, Note, Screen, Waiting } from '../../src/ui/parts'
import { Text } from '../../src/ui/theme'
import { SIZES } from '../../src/ui/tokens'

/** Answers one app control request. The person unlocks the phone for each request. */
export default function Control() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { session } = useConnection()
  if (session.kind !== 'paired') return <Redirect href="/connect" />
  return (
    <LockedDoor key={id} approval title={t('computer.review')}>
      <Decision id={id} />
    </LockedDoor>
  )
}

function Decision({ id }: { id: string }) {
  const { session, phase, lists } = useConnection()
  const credentials = session.kind === 'paired' && phase.kind === 'connected' ? session.credentials : undefined
  const item = findControl(lists, id)
  /** Set as soon as a press is accepted, before the screen draws again, so a second press sends nothing. */
  const sent = useRef(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string>()
  const [answer, setAnswer] = useState<'allowed' | 'refused'>()
  // Ignore a press meant for whatever was here before.
  useLayoutEffect(() => gate.changed(), [id])
  const choose = async (allow: boolean) => {
    if (!credentials || !item || sent.current || AppState.currentState !== 'active' || !gate.tap()) return
    sent.current = true
    setBusy(true)
    setFailed(undefined)
    try {
      const api = appControl(fetch, credentials)
      await (item.kind === 'ask' ? api.answer(id, allow) : api.permit(id))
      setAnswer(allow ? 'allowed' : 'refused')
    } catch (e) {
      // Nothing is sent again by itself. The person decides after seeing whether the request is still here.
      sent.current = false
      if (e instanceof RequestFailed && e.code === 'locked') {
        setFailed(t('ask.locked'))
        router.push('/admin')
      } else setFailed((e instanceof RequestFailed && e.detail) || t('computer.failed'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Screen back linked title={t('computer.review')}>
      {answer ? (
        <Text accessibilityLiveRegion="polite">{t(`computer.${answer}`)}</Text>
      ) : item ? (
        <View style={{ gap: SIZES['space.3'] }}>
          <Text kind="row-title" color="strong" accessibilityRole="header">
            {controlTitle(item)}
          </Text>
          {item.kind === 'ask' && (
            <>
              <Text kind="caption" color="muted" selectable>
                {item.ask.app.id}
              </Text>
              <Text selectable>{t('computer.ask.reason', { reason: item.ask.reason })}</Text>
              {controlFacts(item.ask).map((fact) => (
                <Text key={fact} selectable>
                  {fact}
                </Text>
              ))}
            </>
          )}
          {failed && <Note>{failed}</Note>}
          <Button
            kind="primary"
            label={t(
              item.kind === 'denied'
                ? 'computer.permit'
                : item.ask.kind === 'use'
                  ? 'computer.ask.allow'
                  : 'computer.ask.allowOnce',
            )}
            disabled={busy || !credentials}
            onPress={() => void choose(true)}
          />
          {item.kind === 'ask' && (
            <Button label={t('computer.ask.deny')} disabled={busy || !credentials} onPress={() => void choose(false)} />
          )}
        </View>
      ) : lists.computer ? (
        <Note>{t('computer.ended')}</Note>
      ) : (
        <Waiting />
      )}
    </Screen>
  )
}
