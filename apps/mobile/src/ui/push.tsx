import {
  notificationChannels,
  notificationLevels,
  type NotificationChannel,
  type NotificationLevel,
  type AppPushStatus,
} from '@pitter/protocol'
import * as Notifications from 'expo-notifications'
import { router, useFocusEffect, usePathname, useRootNavigationState, type Href } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Alert, AppState, Linking, Platform, View } from 'react-native'
import { notificationDecision } from '../connection/approvals'
import { appPush } from '../connection/push'
import { RequestFailed } from '../connection/api'
import { useConnection } from '../connection/provider'
import { lang, t, type TextKey } from '../i18n'
import { pushOn, savePushOn } from '../state/device-prefs'
import { placeOfPush, showPush } from '../state/push'
import { Choice, Toggle } from './field'
import { Button, Card } from './parts'
import { Text } from './theme'
import { SIZES } from './tokens'

const platform = Platform.OS === 'ios' ? 'ios' : 'android'

/** The screen being viewed now. Its notifications are not shown while the app is in front. */
let watching = ''
Notifications.setNotificationHandler({
  handleNotification: async (n) => {
    const { data } = n.request.content
    // The test notification is sent from the settings screen, so always show it.
    const show = showPush(data ?? {}, watching)
    return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: false, shouldSetBadge: false }
  },
})

// Android keeps the first importance and vibration of a channel. Changing them later needs a new channel ID.
function channelStyle(id: NotificationChannel): Omit<Notifications.NotificationChannelInput, 'name'> {
  const { HIGH, DEFAULT, LOW } = Notifications.AndroidImportance
  if (id === 'pr') return { importance: DEFAULT, enableVibrate: false }
  return { importance: id === 'usage' ? LOW : HIGH }
}

/** The address Apple or Google gave this phone's app. Fails if the app was built without notifications. */
async function pushToken() {
  if (platform === 'android')
    for (const id of notificationChannels)
      await Notifications.setNotificationChannelAsync(id, {
        name: id === 'default' ? 'Pitter' : t(id === 'failed' ? 'push.workflowFailed' : `push.${id}`),
        ...channelStyle(id),
      })
  if (platform === 'ios') {
    const options = { isAuthenticationRequired: true, opensAppToForeground: true }
    const deny = { identifier: 'deny', buttonTitle: t('approval.deny'), options: { ...options, isDestructive: true } }
    await Notifications.setNotificationCategoryAsync('approval', [
      { identifier: 'review', buttonTitle: t('approval.review'), options },
      deny,
    ])
    await Notifications.setNotificationCategoryAsync('approvalOnce', [
      { identifier: 'approve', buttonTitle: t('approval.approve'), options },
      deny,
    ])
  }
  const { data } = await Notifications.getDevicePushTokenAsync()
  return { platform, token: String(data), lang } as const
}

function opensPath(action: string, path: string) {
  return (
    action === Notifications.DEFAULT_ACTION_IDENTIFIER ||
    (path.startsWith('/approval/') && ['review', 'deny', 'approve'].includes(action))
  )
}
function usePushApi() {
  const { session } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  return useMemo(() => (c ? appPush(fetch, c) : undefined), [c])
}

function usePushTap() {
  const response = Notifications.useLastNotificationResponse()
  const ready = useRootNavigationState()?.key
  const [tap, setTap] = useState<Notifications.NotificationResponse | null>(null)
  useEffect(() => {
    if (platform !== 'android' || !ready) return
    // Android can deliver the intent before React resumes. Read the native copy
    // again in case the response event was missed while the app was suspended.
    const refresh = () => {
      setTap(
        AppState.currentState === 'active' ? (Notifications.getLastNotificationResponse() ?? response ?? null) : null,
      )
    }
    const subscription = AppState.addEventListener('change', refresh)
    refresh()
    return () => subscription.remove()
  }, [ready, response])
  return platform === 'android' ? ready && tap : response
}

/** Renews the registration on every connection and opens the screen of a tapped notification. Rendered only on a connected phone. */
export function PushListener({ locked }: { locked?: () => boolean } = {}) {
  const { phase, session, lists } = useConnection()
  const generation = useRef(0)
  const credentials = session.kind === 'paired' ? session.credentials : undefined
  const handled = useRef<string>('')
  const api = usePushApi()
  const path = usePathname()
  const tapped = usePushTap()
  const connected = phase.kind === 'connected'
  useEffect(
    () => () => {
      generation.current++
    },
    [credentials, connected],
  )
  useEffect(() => {
    watching = path
  }, [path])
  useEffect(() => {
    if (!api || !connected || !pushOn()) return
    // The address changes when the app is reinstalled or moved to another phone. On failure, it is sent again on the next connection.
    void (async () => {
      if (!(await Notifications.getPermissionsAsync()).granted) return
      await api.enable(await pushToken())
      // It is sent again on the next connection, so this does not need attention now.
    })().catch((e: unknown) => console.info('Could not renew the notification registration', e))
  }, [api, connected])
  useEffect(() => {
    if (!tapped) return
    const payload = tapped.notification.request.content.data
    const path = placeOfPush(payload, lists.teams?.assistant)
    if (path === '/new?assistant=1' && !lists.teams) return
    const action = tapped.actionIdentifier
    if (!opensPath(action, path)) return
    const key = JSON.stringify([tapped.notification.request.identifier, action, path, tapped.notification.date])
    if (handled.current === key) return
    router.navigate((payload?.kind === 'needsYou' ? path.replace(/^\/session\//, '/reply/') : path) as Href)
    handled.current = key
    Notifications.clearLastNotificationResponse()
    if (platform === 'ios' && path.startsWith('/approval/') && (action === 'approve' || action === 'deny')) {
      const at = generation.current
      const active = () => generation.current === at && !locked?.()
      const failed = () => Alert.alert(t('approval.decisionFailed'))
      if (!connected || session.kind !== 'paired' || locked?.()) failed()
      else
        void notificationDecision(fetch, session.credentials, path.slice('/approval/'.length), action, active).then(
          (sent) => {
            if (sent === false) failed()
          },
          failed,
        )
    }
  }, [tapped, connected, session, locked, lists.teams])
  return null
}

type PushNote = { key: TextKey; bad: boolean; settings?: boolean }

/** Notification settings for this phone. */
export function PushCard() {
  const { phase } = useConnection()
  const api = usePushApi()
  const connected = phase.kind === 'connected'
  const [preferences, setPreferences] = useState<{ level: NotificationLevel; failed: boolean }>()
  const [status, setStatus] = useState<AppPushStatus>()
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<PushNote>()
  const turn = useRef(0)
  const [failedAttempt, setFailedAttempt] = useState<number>()
  const [attempt, retry] = useState(0)
  const on = !!status?.subscribed && pushOn()

  useFocusEffect(
    useCallback(() => {
      if (!api || !connected) return
      const mine = ++turn.current
      let active = true
      setFailedAttempt(undefined)
      setPreferences(undefined)
      api.preferences().then(
        (p) => active && setPreferences(p),
        () => {},
      )
      api.status().then(
        (s) => mine === turn.current && setStatus(s),
        () => {
          if (mine === turn.current) {
            setStatus(undefined)
            setFailedAttempt(attempt)
          }
        },
      )
      return () => {
        active = false
        ++turn.current
      }
    }, [api, connected, attempt]),
  )

  const run = async (work: () => Promise<void>, failed: TextKey) => {
    if (busy) return
    setBusy(true)
    setNote(undefined)
    ++turn.current
    try {
      await work()
    } catch (e) {
      if (!(e instanceof RequestFailed)) throw e
      setNote({ key: failed, bad: true })
    } finally {
      setBusy(false)
    }
  }
  const turnOn = async () => {
    const p = await Notifications.requestPermissionsAsync()
    if (!p.granted) return setNote({ key: 'push.denied', bad: true, settings: true })
    const input = await pushToken().catch((e: unknown) => {
      console.warn('Could not get the notification address', e)
      return undefined
    })
    if (!input) return setNote({ key: 'push.noToken', bad: true })
    setStatus(await api!.enable(input))
    savePushOn(true)
  }
  const turnOff = async () => {
    setStatus(await api!.disable())
    savePushOn(false)
  }
  const testing = async () => {
    await api!.test()
    setNote({ key: 'push.sent', bad: false })
  }

  if (!api || (!status && !connected)) return null
  if (!status)
    return failedAttempt === attempt ? (
      <View style={{ gap: SIZES['space.3'] }}>
        <Text accessibilityRole="alert">{t('push.readFailed')}</Text>
        <Button label={t('update.retry')} onPress={() => retry((n) => n + 1)} />
      </View>
    ) : (
      <Text color="muted">{t('common.loading')}</Text>
    )
  const ready = status.ready[platform]
  return (
    <Card>
      <Toggle
        first
        label={t('push.title')}
        help={t('push.help')}
        on={on}
        disabled={busy || !connected || (!ready && !on)}
        onPress={() => void run(on ? turnOff : turnOn, 'push.failed')}
      />
      {preferences && (
        <>
          <View style={{ padding: SIZES['space.4'] }}>
            <Text>{t('push.level')}</Text>
            <Text kind="support" color="muted">
              {t('push.levelHelp')}
            </Text>
          </View>
          {notificationLevels.map((level) => (
            <Choice
              key={level}
              on={preferences.level === level}
              label={t(`push.${level}`)}
              disabled={busy || !connected}
              onPress={() => void run(async () => setPreferences(await api.preferences({ level })), 'push.failed')}
            />
          ))}
          <Toggle
            label={t('push.workflowFailed')}
            on={preferences.failed}
            disabled={busy || !connected}
            onPress={() =>
              void run(
                async () => setPreferences(await api.preferences({ failed: !preferences.failed })),
                'push.failed',
              )
            }
          />
        </>
      )}
      <PushFeedback on={on} ready={ready} note={note} busy={busy} test={() => void run(testing, 'push.testFailed')} />
    </Card>
  )
}

function PushFeedback({
  on,
  ready,
  note,
  busy,
  test,
}: {
  on: boolean
  ready: boolean
  note: PushNote | undefined
  busy: boolean
  test(): void
}) {
  if (!on && ready && !note) return null
  return (
    <View style={{ padding: SIZES['space.4'], paddingTop: 0, gap: SIZES['space.3'] }}>
      {!ready && (
        <Text kind="support" color="need">
          {t(platform === 'ios' ? 'push.noKeyIos' : 'push.noKeyAndroid')}
        </Text>
      )}
      {note && (
        <Text kind="support" color={note.bad ? 'need' : 'muted'} accessibilityRole="alert">
          {t(note.key)}
        </Text>
      )}
      {note?.settings && <Button label={t('push.settings')} onPress={() => void Linking.openSettings()} />}
      {on && ready && <Button label={t('push.test')} busy={busy} onPress={test} />}
    </View>
  )
}
