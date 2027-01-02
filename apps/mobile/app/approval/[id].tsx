import { serverText } from '../../src/i18n/server-text'
import { koreanSettingsPreview, formatDateTime, type ApprovalPreview } from '@pitter/protocol'
import { RequestFailed } from '../../src/connection/api'
import { router, Redirect, useLocalSearchParams } from 'expo-router'
import { useEffect, useState } from 'react'
import { AppState } from 'react-native'
import { useConnection } from '../../src/connection/provider'
import { approvalApi } from '../../src/connection/approvals'
import { lang, t } from '../../src/i18n'
import { Button, Screen, Note, Waiting } from '../../src/ui/parts'
import { Text } from '../../src/ui/theme'
import { LockedDoor } from '../../src/ui/app-lock'
import { gate } from '../../src/state/press'

export default function Approval() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { session } = useConnection()
  if (session.kind !== 'paired') return <Redirect href="/connect" />
  return (
    <LockedDoor key={id} approval title={t('approval.review')}>
      <Decision id={id} />
    </LockedDoor>
  )
}
function Decision({ id }: { id: string }) {
  const { session, phase, lists } = useConnection()
  const credentials = session.kind === 'paired' && phase.kind === 'connected' ? session.credentials : undefined
  const [request, setRequest] = useState<ApprovalPreview>()
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [turn, reload] = useState(0)
  const live = lists.approvals?.find((r) => r.id === id)?.state
  useEffect(() => {
    let active = true
    if (credentials)
      void approvalApi(fetch, credentials, id)
        .preview()
        .then(
          (r) => {
            if (active && r.id === id) {
              setRequest(r)
              setFailed(false)
            }
          },
          () => {
            if (active) setFailed(true)
          },
        )
    return () => {
      active = false
    }
  }, [credentials, id, live, turn])
  const choose = async (decision: 'approve' | 'deny') => {
    if (
      !credentials ||
      !request?.token ||
      request.id !== id ||
      busy ||
      !gate.tap() ||
      AppState.currentState !== 'active'
    )
      return
    setBusy(true)
    setFailed(false)
    try {
      await approvalApi(fetch, credentials, id).decide({ decision, token: request.token, digest: request.digest })
    } catch (e) {
      if (e instanceof RequestFailed && e.code === 'locked') router.push('/admin')
      setFailed(true)
    } finally {
      setBusy(false)
      reload((n) => n + 1)
    }
  }
  return (
    <Screen back linked title={t('approval.review')}>
      {(!credentials || failed) && <Note>{t('approval.error')}</Note>}
      {credentials && request?.id === id ? (
        <>
          <Text kind="row-title">{serverText(request.summary)}</Text>
          <Text selectable>{request.target}</Text>
          <Text selectable>
            {lang === 'ko' && request.impact.includes('\nProposed · ')
              ? koreanSettingsPreview(request.impact)
              : serverText(request.impact)}
          </Text>
          {request.state === 'pending' && (
            <Text kind="support">{t('approval.expiresAt', { time: formatDateTime(request.expiresAt, lang) })}</Text>
          )}
          {request.state === 'pending' ? (
            <>
              <Button label={t('approval.approve')} disabled={busy} onPress={() => void choose('approve')} />
              <Button label={t('approval.deny')} disabled={busy} onPress={() => void choose('deny')} />
            </>
          ) : (
            <Text accessibilityLiveRegion="polite">{t(`approval.${request.state}`)}</Text>
          )}
        </>
      ) : (
        credentials && !failed && <Waiting />
      )}
    </Screen>
  )
}
