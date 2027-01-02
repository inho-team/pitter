import type { DeviceSummary, PairCode, RemoteStatus, UnlockStatus } from '@pitter/protocol'
import { DelegationSettings } from '../src/ui/delegation'
import { useFocusEffect } from 'expo-router'
import { useCallback, useMemo, useRef, useState } from 'react'
import { View } from 'react-native'
import { admin, RequestFailed } from '../src/connection/api'
import { useConnection } from '../src/connection/provider'
import { ago, t } from '../src/i18n'
import { isPin, lockView, unlock, watchRegistrations } from '../src/state/admin'
import { LockedDoor } from '../src/ui/app-lock'
import { Field } from '../src/ui/field'
import { Button, Card, Fact, Note, Screen, SectionTitle, Waiting } from '../src/ui/parts'
import { Sheet } from '../src/ui/sheet'
import { Text, useColors } from '../src/ui/theme'
import { SIZES } from '../src/ui/tokens'
import { useNow } from '../src/ui/use-now'

type Opened = { devices: DeviceSummary[]; remote: RemoteStatus }

/** The admin screen. Shows registered devices and access status only while the lock is open with the PIN. */
export default function Admin() {
  return (
    <LockedDoor title={t('admin.title')}>
      <AdminBody />
    </LockedDoor>
  )
}

function useAdmin() {
  const { session, phase, live } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  const api = useMemo(() => (c ? admin(fetch, c) : undefined), [c])
  const connected = phase.kind === 'connected'
  const [status, setStatus] = useState<UnlockStatus>()
  const [opened, setOpened] = useState<Opened>()
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [code, setCode] = useState<PairCode>()
  /** The device we are asking about removing. */
  const [asking, setAsking] = useState<string>()
  const turn = useRef(0)

  const read = useCallback(async () => {
    if (!api || !connected) return
    const mine = ++turn.current
    const fresh = () => mine === turn.current
    try {
      const token = unlock.token()
      if (token) {
        try {
          const [devices, remote] = await Promise.all([api.devices(token), api.remote(token)])
          if (fresh()) setOpened({ devices, remote })
          return
        } catch (e) {
          // The computer locked again. Ask for the PIN again.
          if (!fresh()) return
          if (!(e instanceof RequestFailed) || e.code !== 'locked') throw e
          unlock.clear()
        }
      }
      const next = await api.status()
      if (!fresh()) return
      setOpened(undefined)
      setCode(undefined)
      setStatus(next)
    } catch (e) {
      if (!(e instanceof RequestFailed)) throw e
      if (fresh()) setProblem(t('admin.readFailed'))
    }
  }, [api, connected])
  // On reconnect, read changes and it is read again.
  useFocusEffect(
    useCallback(() => {
      void read()
      const leave = watchRegistrations(live, unlock, read)
      return () => {
        turn.current++
        leave()
      }
    }, [live, read]),
  )

  /** If it locked again, go back to the PIN screen. */
  const run = async (work: (token: string) => Promise<void>, failed: string) => {
    const token = unlock.token()
    if (!api || busy) return
    if (!token) return void read()
    setBusy(true)
    setProblem('')
    try {
      await work(token)
    } catch (e) {
      if (!(e instanceof RequestFailed)) throw e
      if (e.code === 'would_disconnect') setProblem(t('admin.thisPhone'))
      else if (e.code !== 'locked') setProblem(failed)
    }
    await read()
    setBusy(false)
  }

  const open = async () => {
    if (!api || busy || !isPin(pin)) return
    setBusy(true)
    setProblem('')
    try {
      unlock.put(await api.unlock(pin))
      setPin('')
    } catch (e) {
      if (!(e instanceof RequestFailed)) throw e
      setPin('')
      setProblem(
        e.code === 'pin_wrong'
          ? t('admin.pinWrong')
          : e.code === 'pin_locked' || e.code === 'pin_not_set'
            ? ''
            : t('admin.unlockFailed'),
      )
    }
    await read()
    setBusy(false)
  }

  const lock = () => {
    unlock.clear()
    setOpened(undefined)
    setCode(undefined)
    // Tell the computer too. Even if it is out of reach, this phone has dropped the token.
    void api?.lock().catch(() => undefined)
    void read()
  }
  const revoke = (id: string) => {
    setAsking(undefined)
    void run(async (token) => void (await api?.revoke(token, id)), t('admin.revokeFailed'))
  }
  const makeCode = () => void run(async (token) => setCode(await api?.code(token)), t('admin.codeFailed'))
  return {
    connected,
    status,
    opened,
    pin,
    setPin,
    busy,
    problem,
    code,
    asking,
    setAsking,
    read,
    open,
    lock,
    revoke,
    makeCode,
  }
}

function AdminBody() {
  const colors = useColors()
  const now = useNow()
  const {
    connected,
    status,
    opened,
    pin,
    setPin,
    busy,
    problem,
    code,
    asking,
    setAsking,
    read,
    open,
    lock,
    revoke,
    makeCode,
  } = useAdmin()
  const head = { back: true, linked: true, title: t('admin.title') }
  const alert = problem !== '' && (
    <Text kind="support" color="need" accessibilityRole="alert" accessibilityLiveRegion="assertive">
      {problem}
    </Text>
  )
  if (opened) {
    const { devices, remote } = opened
    const target = devices.find((d) => d.id === asking)
    return (
      <Screen {...head}>
        <View style={{ gap: SIZES['space.2'], paddingTop: SIZES['space.2'] }}>
          {alert}
          {!connected && (
            <Text kind="support" color="muted">
              {t('admin.offline')}
            </Text>
          )}
        </View>
        <DelegationSettings connected={connected} />
        <RemoteInfo remote={remote} />
        <SectionTitle>{t('admin.devices')}</SectionTitle>
        <Card>
          {devices.map((d, i) => (
            <View
              key={d.id}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: SIZES['space.3'],
                paddingHorizontal: SIZES['space.4'],
                paddingVertical: SIZES['space.2'],
                borderTopWidth: i === 0 ? 0 : 1,
                borderTopColor: colors.lineSubtle,
              }}
            >
              <View style={{ flex: 1 }}>
                <Text color="strong">{d.name}</Text>
                <Text kind="support" color="muted">
                  {d.lastSeenAt === undefined
                    ? t('admin.neverSeen')
                    : now - d.lastSeenAt < 60_000
                      ? t('admin.seenNow')
                      : t('admin.lastSeen', { when: ago(t, d.lastSeenAt, now) })}
                </Text>
              </View>
              <Button
                label={t('admin.revoke')}
                accessibilityLabel={t('admin.revokeNamed', { name: d.name })}
                disabled={busy || !connected}
                onPress={() => setAsking(d.id)}
              />
            </View>
          ))}
        </Card>
        {target && (
          <Card style={{ marginTop: SIZES['space.3'], padding: SIZES['space.4'], gap: SIZES['space.3'] }}>
            <Text kind="row-title" color="strong" accessibilityRole="header">
              {t('admin.revokeAsk', { name: target.name })}
            </Text>
            <Text kind="support" color="need">
              {t('admin.revokeBody')}
            </Text>
            <View style={{ flexDirection: 'row', gap: SIZES['space.2'] }}>
              <View style={{ flex: 1 }}>
                <Button label={t('settings.cancel')} onPress={() => setAsking(undefined)} />
              </View>
              <View style={{ flex: 1 }}>
                <Button kind="danger" label={t('admin.revoke')} busy={busy} onPress={() => revoke(target.id)} />
              </View>
            </View>
          </Card>
        )}

        <SectionTitle>{t('admin.add')}</SectionTitle>
        <View style={{ gap: SIZES['space.3'] }}>
          {code && code.expiresAt > now ? (
            <Card style={{ padding: SIZES['space.4'], gap: SIZES['space.2'] }}>
              <Text kind="screen-title" color="strong" selectable accessibilityLabel={code.code.split('').join(' ')}>
                {code.code}
              </Text>
              <Text kind="support" color="muted">
                {t('admin.codeHelp', { minutes: Math.max(1, Math.floor((code.expiresAt - now) / 60_000)) })}
              </Text>
            </Card>
          ) : (
            <Text kind="support" color="muted">
              {t(remote.enabled ? 'admin.addHelp' : 'admin.remoteFirst')}
            </Text>
          )}
          <Button label={t('admin.makeCode')} disabled={busy || !connected || !remote.enabled} onPress={makeCode} />
          <Button label={t('admin.lock')} disabled={busy} onPress={lock} />
        </View>
      </Screen>
    )
  }
  if (!status)
    return (
      <Screen {...head}>
        {problem ? (
          <Note action={<Button label={t('admin.retry')} disabled={!connected} onPress={() => void read()} />}>
            {problem}
          </Note>
        ) : (
          <Waiting />
        )}
      </Screen>
    )
  const view = lockView(status)
  return (
    <Screen {...head}>
      {view === 'ask' ? (
        <View style={{ gap: SIZES['space.4'], paddingTop: SIZES['space.4'] }}>
          <Text color="muted">{t('admin.lockedHelp')}</Text>
          <Field
            label={t('admin.pin')}
            autoFocus
            secureTextEntry
            keyboardType="number-pad"
            maxLength={12}
            textContentType="oneTimeCode"
            value={pin}
            editable={!busy}
            onChangeText={(v) => setPin(v.replace(/\D/g, ''))}
            onSubmitEditing={() => void open()}
          />
          {alert}
          {status.triesLeft < 5 && (
            <Text kind="support" color="need">
              {t('admin.triesLeft', { n: status.triesLeft })}
            </Text>
          )}
          <Button
            kind="primary"
            label={t(busy ? 'admin.unlocking' : 'admin.unlock')}
            busy={busy}
            disabled={!isPin(pin) || !connected}
            onPress={() => void open()}
          />
          {!connected && (
            <Text kind="support" color="muted">
              {t('admin.offline')}
            </Text>
          )}
        </View>
      ) : (
        <Note
          title={t(view === 'noPin' ? 'admin.noPin' : 'admin.pinLocked')}
          action={
            <View style={{ gap: SIZES['space.2'] }}>
              {view === 'noPin' && <PinGuide />}
              <Button label={t('admin.retry')} disabled={!connected} onPress={() => void read()} />
            </View>
          }
        >
          {t(view === 'noPin' ? 'admin.noPinBody' : 'admin.pinLockedBody')}
        </Note>
      )}
    </Screen>
  )
}

/** The PIN can only be set on the computer, so say where. */
function PinGuide() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button kind="primary" label={t('admin.pinGuide')} onPress={() => setOpen(true)} />
      {open && (
        <Sheet visible title={t('admin.pinGuide')} onClose={() => setOpen(false)} detents={['content-fit', 'large']}>
          {(['admin.pinStep1', 'admin.pinStep2', 'admin.pinStep3'] as const).map((step, i) => (
            <Text key={step}>{`${i + 1}. ${t(step)}`}</Text>
          ))}
        </Sheet>
      )}
    </>
  )
}

function RemoteInfo({ remote }: { remote: RemoteStatus }) {
  return (
    <>
      <SectionTitle>{t('admin.remote')}</SectionTitle>
      <Card>
        <Fact first name={t('admin.remoteState')} value={t(remote.enabled ? 'admin.on' : 'admin.off')} />
        {!!remote.url && <Fact name={t('admin.remoteUrl')} value={remote.url.replace(/^https:\/\//, '')} />}
        <Fact name="Tailscale" value={t(`admin.tailscale.${remote.tailscale}`)} />
      </Card>
    </>
  )
}
