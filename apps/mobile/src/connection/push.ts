import { notificationLevels, type NotificationLevel, type AppPushInput, type AppPushStatus } from '@pitter/protocol'
import { call, RequestFailed, type Fetch, type Credentials } from './api'

/** Registers this phone's app for notifications. Old servers do not have this address and refuse. */
export function appPush(doFetch: Fetch, c: Credentials) {
  const send = async (init: Parameters<typeof call>[3]): Promise<AppPushStatus> => {
    const v = (await call(doFetch, c, '/api/v1/push/app', init)) as Partial<AppPushStatus>
    if (typeof v !== 'object' || v === null || typeof v.subscribed !== 'boolean' || !v.ready)
      throw new RequestFailed('refused')
    return v as AppPushStatus
  }
  return {
    async preferences(patch?: { level?: NotificationLevel; failed?: boolean }) {
      const data = (await call(
        doFetch,
        c,
        '/api/v1/settings',
        patch ? { method: 'PATCH', body: { notify: patch } } : {},
      )) as { notify?: { level?: NotificationLevel; failed?: boolean } }
      const { level, failed } = data.notify ?? {}
      if (!level || !notificationLevels.includes(level) || typeof failed !== 'boolean')
        throw new RequestFailed('refused')
      return { level, failed }
    },
    status: () => send({}),
    async enable(body: AppPushInput) {
      try {
        return await send({ method: 'POST', body })
      } catch (e) {
        if (!(e instanceof RequestFailed) || e.status !== 400 || !('environment' in body)) throw e
        // Servers up to v0.6.9 refuse a registration that names the Apple server.
        const { environment: _, ...known } = body
        return send({ method: 'POST', body: known })
      }
    },
    disable: () => send({ method: 'DELETE' }),
    /** Fails with push_failed if Apple or Google does not accept it. */
    test: () => call(doFetch, c, '/api/v1/push/app/test', { method: 'POST', body: {}, timeoutMs: 25_000 }),
  }
}
