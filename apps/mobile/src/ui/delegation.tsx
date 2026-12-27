import { DELEGATION_MAX, type DelegationStatus } from '@pitter/protocol'
import { useEffect, useMemo, useState } from 'react'
import { Switch, View } from 'react-native'
import { useLocalSearchParams } from 'expo-router'
import { delegationApi } from '../connection/delegation'
import { useConnection } from '../connection/provider'
import { unlock } from '../state/admin'
import { findSession, type SessionRef } from '../state/views'
import { t } from '../i18n'
import { Button, Card, SectionTitle } from './parts'
import { Field } from './field'
import { Text } from './theme'

export function DelegationSettings({ connected }: { connected: boolean }) {
  const { hostId, sessionId } = useLocalSearchParams<{ hostId?: string; sessionId?: string }>()
  return hostId && sessionId && connected ? (
    <DelegationCard key={JSON.stringify([hostId, sessionId])} hostId={hostId} sessionId={sessionId} />
  ) : null
}

function DelegationCard({ hostId, sessionId }: SessionRef) {
  const { session, lists } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  const api = useMemo(() => (c ? delegationApi(fetch, c) : undefined), [c])
  const [status, setStatus] = useState<DelegationStatus>()
  const [failed, fail] = useState(false)
  const [busy, setBusy] = useState(false)
  const [enabled, enable] = useState(false)
  const [nested, nest] = useState(false)
  const [max, setMax] = useState('6')
  useEffect(() => {
    const token = unlock.token()
    if (!api || !token || busy) return
    let live = true
    const read = (initial: boolean) =>
      void api.delegation(token, hostId, sessionId).then(
        (value) => {
          if (!live) return
          setStatus(value)
          if (initial) {
            enable(!!value.setting)
            nest(value.setting?.depth === 2)
            setMax(String(value.setting?.max ?? 6))
          }
        },
        () => {
          if (live) fail(true)
        },
      )
    read(true)
    const timer = setInterval(() => read(false), 5000)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [api, hostId, sessionId, busy])
  function save() {
    const token = unlock.token()
    if (!token || !api) return fail(true)
    setBusy(true)
    fail(false)
    void api
      .delegation(token, hostId, sessionId, enabled ? { max: Number(max), depth: nested ? 2 : 1 } : null)
      .then(setStatus, () => fail(true))
      .finally(() => setBusy(false))
  }
  const valid = /^\d+$/.test(max) && Number(max) >= 1 && Number(max) <= DELEGATION_MAX
  return (
    <>
      <SectionTitle>{t('delegation.title')}</SectionTitle>
      <Card>
        <Text>{findSession(lists, { hostId, sessionId })?.title ?? sessionId}</Text>
        {failed && <Text color="need">{t('delegation.failed')}</Text>}
        {status?.setting && <Text>{t('delegation.count', { open: status.open, max: status.setting.max })}</Text>}
        {status?.setting && status.open >= status.setting.max && <Text>{t('delegation.full')}</Text>}
        {status && (
          <>
            <View>
              <Text>{t('delegation.enable')}</Text>
              <Switch
                accessibilityLabel={t('delegation.enable')}
                disabled={busy}
                value={enabled}
                onValueChange={enable}
              />
            </View>
            {enabled && (
              <>
                <Field
                  keyboardType="number-pad"
                  editable={!busy}
                  label={t('delegation.max')}
                  hint={`1–${DELEGATION_MAX}`}
                  value={max}
                  onChangeText={setMax}
                />
                <Text>{t('delegation.nested')}</Text>
                <Switch
                  accessibilityLabel={t('delegation.nested')}
                  disabled={busy}
                  value={nested}
                  onValueChange={nest}
                />
              </>
            )}
            <Button label={t('delegation.save')} disabled={busy || (enabled && !valid)} onPress={save} />
          </>
        )}
      </Card>
    </>
  )
}
