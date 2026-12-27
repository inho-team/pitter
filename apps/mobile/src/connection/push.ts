import { notificationLevels, type NotificationLevel, type AppPushInput, type AppPushStatus } from '@pitter/protocol'
import { call, RequestFailed, type Fetch, type Credentials } from './api'

/** Registers this phone's app for notifications. Old servers do not have this address and refuse. */
export function appPush(doFetch: Fetch, c: Credentials) {
  const send = async (init: Parameters<typeof call>[3]): Promise<AppPushStatus> => {
    const v = (await call(doFetch, c.origin, '/api/v1/push/app', { token: c.token, ...init })) as Partial<AppPushStatus>
    if (typeof v !== 'object' || v === null || typeof v.subscribed !== 'boolean' || !v.ready)
      throw new RequestFailed('refused')
    return v as AppPushStatus
  }
  return {
    async preferences(patch?: { level?: NotificationLevel; failed?: boolean }) {
      const data = (await call(doFetch, c.origin, '/api/v1/settings', {
        token: c.token,
        ...(patch ? { method: 'PATCH', body: { notify: patch } } : {}),
      })) as { notify?: { level?: NotificationLevel; failed?: boolean } }
      const { level, failed } = data.notify ?? {}
      if (!level || !notificationLevels.includes(level) || typeof failed !== 'boolean')
        throw new RequestFailed('refused')
      return { level, failed }
    },
    status: () => send({}),
    enable: (body: AppPushInput) => send({ method: 'POST', body }),
    disable: () => send({ method: 'DELETE' }),
    /** Fails with push_failed if Apple or Google does not accept it. */
    test: () =>
      call(doFetch, c.origin, '/api/v1/push/app/test', { method: 'POST', token: c.token, body: {}, timeoutMs: 25_000 }),
  }
}
