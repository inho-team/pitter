import { notificationChannels, type AppPushInput, type NotificationChannel } from '@pitter/protocol'
import * as Application from 'expo-application'
import * as Notifications from 'expo-notifications'
import { useEffect } from 'react'
import { AppState, Platform } from 'react-native'
import type { appPush } from '../connection/push'
import { lang, t } from '../i18n'
import { pushOn } from '../state/device-prefs'

export const platform = Platform.OS === 'ios' ? 'ios' : 'android'
const RENEW_MS = 15 * 60_000
/** Opening Control Center or Face ID also counts as leaving and returning. */
const RETURN_MS = 60_000

// Android keeps the first importance and vibration of a channel. Changing them later needs a new channel ID.
function channelStyle(id: NotificationChannel): Omit<Notifications.NotificationChannelInput, 'name'> {
  const { HIGH, DEFAULT, LOW } = Notifications.AndroidImportance
  if (id === 'pr') return { importance: DEFAULT, enableVibrate: false }
  return { importance: id === 'usage' ? LOW : HIGH }
}

/** Which Apple server this build's address belongs to. Unknown for builds without a provisioning profile, such as the App Store's. */
async function appleEnvironment() {
  const name = await Application.getIosPushNotificationServiceEnvironmentAsync().catch(() => null)
  if (name === 'production') return { environment: 'production' } as const
  return name === 'development' ? ({ environment: 'sandbox' } as const) : {}
}

async function registration(token: string): Promise<AppPushInput> {
  return platform === 'ios' ? { platform, token, lang, ...(await appleEnvironment()) } : { platform, token, lang }
}

/** The address Apple or Google gave this phone's app. Fails if the app was built without notifications. */
export async function pushToken(): Promise<AppPushInput> {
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
  return registration(String(data))
}

/** Keeps this phone's address on the computer current while connected. A failed attempt is made again at the next one. */
export function useRegistrationRenewal(api: ReturnType<typeof appPush> | undefined, connected: boolean) {
  useEffect(() => {
    if (!api || !connected) return
    let active = true
    let asking = false
    let known = ''
    let renewedAt = 0
    const send = async (input: AppPushInput) => {
      // The person may have turned notifications off while the phone was answering.
      if (!active || !pushOn()) return
      await api.enable(input)
      known = input.token
      renewedAt = Date.now()
    }
    const note = (e: unknown) => console.info('Could not renew the notification registration', e)
    const renew = async () => {
      if (asking || !pushOn()) return
      asking = true
      try {
        if ((await Notifications.getPermissionsAsync()).granted) await send(await pushToken())
      } catch (e) {
        note(e)
      } finally {
        asking = false
      }
    }
    // iOS also announces the address each time the app asks for it. The pending renewal sends that one.
    const rotated = Notifications.addPushTokenListener(({ data }) => {
      const token = String(data)
      if (asking || token === known || !pushOn()) return
      void registration(token).then(send).catch(note)
    })
    const returned = AppState.addEventListener('change', (state) => {
      if (state === 'active' && Date.now() - renewedAt >= RETURN_MS) void renew()
    })
    const timer = setInterval(() => void renew(), RENEW_MS)
    void renew()
    return () => {
      active = false
      rotated.remove()
      returned.remove()
      clearInterval(timer)
    }
  }, [api, connected])
}
