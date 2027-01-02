import { createECDH } from 'node:crypto'
import {
  type NotificationLevel,
  alertTarget,
  AppPushInput,
  PushSubscribeInput,
  type Alert,
  type ApiError,
  type AppPushStatus,
  type PushStatus,
} from '@pitter/protocol'
import { pushJson, pushKeys } from './push-content.js'
import type { Context, Hono } from 'hono'
import type { Post } from './apns-http2.js'
import { NativePush, type AppSub, type NativeAlert, type NativeDismiss, type Sent } from './native-push.js'
import type { Store } from '../storage/store.js'
import type { SecretBox } from '../shared/secret-box.js'
import { encryptPayload, generateVapidKeys, vapidAuth, type VapidKeys } from './web-push.js'

type WebSub = PushSubscribeInput & { deviceId: string; createdAt: number }
type Sub = WebSub | AppSub
const isApp = (s: Sub): s is AppSub => 'platform' in s

export type PushOptions = {
  store: Pick<Store, 'getSetting' | 'setSetting' | 'pushSubscriptions'>
  box?: SecretBox
  approvalPending?: (id: string) => boolean
  fetch?: typeof globalThis.fetch
  /** Folder of the keys used to send to the phone app. The user puts the keys there. */
  keyDir: string
  apns?: Post
  log(line: string): void
  now?: () => number
}

const SUBJECT = 'https://krill.invalid'
const setting = 'push.vapid'
type StoredKeys = VapidKeys | { publicKey: string; sealed: string }
// Keep an unsaved identity stable for services sharing the same in-memory store.
const temporary = new WeakMap<PushOptions['store'], VapidKeys>()

function checkedKeys(publicKey: string, privateKey: string): VapidKeys {
  const bytes = Buffer.from(privateKey, 'base64url')
  if (bytes.length !== 32 || bytes.toString('base64url') !== privateKey) throw Error('Invalid push private key')
  const curve = createECDH('prime256v1')
  curve.setPrivateKey(bytes)
  if (curve.getPublicKey().toString('base64url') !== publicKey) throw Error('Invalid push key pair')
  return { publicKey, privateKey }
}

function decode(sealed: string): Buffer {
  const bytes = Buffer.from(sealed, 'base64')
  if (!bytes.length || bytes.toString('base64') !== sealed) throw Error('Invalid sealed push key')
  return bytes
}

/** The push body read by the phone's service worker. Trimmed to fit one encrypted record (long decision and alert text). */
export function pushPayload(a: Alert, lang: 'en' | 'ko', level: NotificationLevel = a.level ?? 'summary'): string {
  const target = alertTarget(a)
  const chat = a.chat ?? a.session
  return pushJson(
    { ...a, level },
    lang,
    (text) => ({
      ...text,
      tag: pushKeys(a).collapseId,
      kind: a.kind,
      ...target,
      ...(!target.assistant && a.kind !== 'approval' && chat
        ? { chat: { hostId: chat.hostId, sessionId: chat.sessionId } }
        : {}),
    }),
    3993,
  )
}

/** Keeps one registration per phone (device) and sends alerts in the device's language: encrypted web push for the web, APNs and FCM for the app. */
export class PushService {
  readonly ready: Promise<void>
  private readonly publicPart: string
  private keys?: VapidKeys
  private subs = new Map<string, Sub>()
  private readonly fetch: typeof globalThis.fetch
  private readonly now: () => number
  private readonly native: NativePush
  private readonly notifications = new Map<string, { recipients: Set<AppSub>; collapseId: string }>()
  /** The newest notification sent to each phone under each collapse ID. That one holds the place in the phone's list. */
  private readonly latest = new WeakMap<AppSub, Map<string, string>>()

  constructor(private readonly o: PushOptions) {
    this.fetch = o.fetch ?? globalThis.fetch
    this.now = o.now ?? Date.now
    this.native = new NativePush({
      keyDir: o.keyDir,
      approvalPending: o.approvalPending,
      now: this.now,
      apns: o.apns,
      fetch: this.fetch,
    })
    const saved = o.store.getSetting<StoredKeys | undefined>(setting, undefined)
    const source = saved === undefined ? (temporary.get(o.store) ?? generateVapidKeys()) : saved
    this.publicPart = typeof source?.publicKey === 'string' ? source.publicKey : ''
    this.ready = this.prepare(source, saved).catch(() => {
      o.log('Could not initialize secure storage for web push')
    })
    for (const s of o.store.pushSubscriptions.list() as Sub[]) this.subs.set(s.deviceId, s)
  }

  private async prepare(source: StoredKeys, saved: StoredKeys | undefined) {
    const { box, store } = this.o
    const { publicKey } = source
    if ('sealed' in source) {
      if (box) this.keys = checkedKeys(publicKey, await box.open(decode(source.sealed)))
      return
    }
    this.keys = checkedKeys(publicKey, source.privateKey)
    if (saved === undefined) temporary.set(store, this.keys)
    if (!box) return
    const data = await box.seal(this.keys.privateKey)
    if (!data.length || (await box.open(data)) !== this.keys.privateKey) throw Error('Push key verification failed')
    this.replace(saved, data)
    temporary.delete(store)
  }

  private replace(before: StoredKeys | undefined, data: Buffer) {
    const { store } = this.o
    // A different service may have updated this setting while the keychain was busy.
    if (JSON.stringify(store.getSetting(setting, undefined)) !== JSON.stringify(before)) return false
    store.setSetting(setting, { publicKey: this.publicPart, sealed: data.toString('base64') })
    return true
  }

  async reseal(change: (data: Buffer) => Promise<Buffer | undefined>): Promise<void> {
    await this.ready
    const before = this.o.store.getSetting<StoredKeys | undefined>(setting, undefined)
    if (!before || !('sealed' in before) || before.publicKey !== this.publicPart) return
    const next = await change(decode(before.sealed))
    if (!next) return
    if (!this.o.box || !next.length) throw Error('Cannot verify resealed push key')
    const keys = checkedKeys(before.publicKey, await this.o.box.open(next))
    if (this.replace(before, next)) this.keys = keys
  }

  private forgetSubscription(deviceId: string): void {
    const sub = this.subs.get(deviceId)
    if (!sub || !isApp(sub)) return
    for (const [id, { recipients }] of this.notifications) {
      if (recipients.delete(sub) && !recipients.size) this.notifications.delete(id)
    }
  }

  publicKey(): string {
    return this.publicPart
  }

  status(deviceId: string): PushStatus {
    return { publicKey: this.publicPart, subscribed: this.subs.has(deviceId) }
  }

  appStatus(deviceId: string): AppPushStatus {
    const s = this.subs.get(deviceId)
    return {
      subscribed: !!s && isApp(s),
      ready: { ios: this.native.ready('ios'), android: this.native.ready('android') },
    }
  }

  has(): boolean {
    return this.subs.size > 0
  }

  subscribe(deviceId: string, input: PushSubscribeInput | AppPushInput): void {
    const before = this.subs.get(deviceId)
    const createdAt = this.now()
    // The phone registers again on every connection, on return to the app and when its address changes.
    // Keep the same record so that notifications already on that phone can still be removed.
    if (before && isApp(before) && 'platform' in input && before.platform === input.platform) {
      Object.assign(before, { environment: undefined }, input, { deviceId, createdAt })
      this.o.store.pushSubscriptions.save(deviceId, before, createdAt)
      return
    }
    const s: Sub = { ...input, deviceId, createdAt }
    this.o.store.pushSubscriptions.save(deviceId, s, s.createdAt)
    this.forgetSubscription(deviceId)
    this.subs.set(deviceId, s)
  }

  unsubscribe(deviceId: string): void {
    if (!this.subs.has(deviceId)) return
    this.o.store.pushSubscriptions.delete(deviceId)
    this.forgetSubscription(deviceId)
    this.subs.delete(deviceId)
  }

  /** Revoking a device also deletes its subscription. */
  dropDevice(deviceId: string): void {
    this.unsubscribe(deviceId)
  }

  /** Sends to every subscription (or only the `only` device). A slow device does not hold up the others. */
  async send(
    alert: NativeAlert,
    opts: { only?: string; timeoutMs?: number; accept?: (device: string) => boolean } = {},
  ): Promise<void> {
    const targets = [...this.subs.values()].filter(
      (s) => (!opts.only || s.deviceId === opts.only) && (!opts.accept || opts.accept(s.deviceId)),
    )
    const timeoutMs = opts.timeoutMs ?? 10_000
    const id = alert.notificationId
    const apps = targets.filter(isApp)
    const collapseId = apps.length ? pushKeys(alert).collapseId : ''
    for (const s of apps) this.occupy(s, collapseId, id ?? '')
    const recipients = id ? new Set(apps) : undefined
    if (id && recipients?.size) {
      // Snapshot before any asynchronous send. Bound IDs that never receive a view.
      this.notifications.set(id, { recipients, collapseId })
      if (this.notifications.size > 1000) this.notifications.delete(this.notifications.keys().next().value!)
    }
    await Promise.all(
      targets.map((s) => (isApp(s) ? this.app(s, alert, timeoutMs, recipients) : this.one(s, alert, timeoutMs))),
    )
  }

  private occupy(s: AppSub, collapseId: string, id: string): void {
    const places = this.latest.get(s) ?? new Map<string, string>()
    this.latest.set(s, places)
    places.delete(collapseId)
    places.set(collapseId, id)
    if (places.size > 200) places.delete(places.keys().next().value!)
  }

  async dismiss(notificationId: string): Promise<void> {
    const sent = this.notifications.get(notificationId)
    if (!sent) return
    const { recipients, collapseId } = sent
    this.notifications.delete(notificationId)
    const targets = [...recipients]
    recipients.clear()
    await Promise.all(
      targets.map((s) => {
        const shownTag = () => (this.latest.get(s)?.get(collapseId) === notificationId ? collapseId : undefined)
        return this.app(s, { kind: 'dismiss', notificationId, shownTag }, 10_000)
      }),
    )
  }

  /** Sends a test notification to the app and returns the result. */
  async testApp(deviceId: string): Promise<Sent | undefined> {
    const s = this.subs.get(deviceId)
    return s && isApp(s) ? this.app(s, { kind: 'test', tag: 'krill-test' }, 10_000) : undefined
  }

  async testWeb(deviceId: string): Promise<Sent | undefined> {
    const s = this.subs.get(deviceId)
    if (!s || isApp(s)) return
    return this.one(s, { kind: 'test', tag: 'krill-test' }, 10_000)
  }

  private async app(
    s: AppSub,
    alert: NativeAlert | NativeDismiss,
    timeoutMs: number,
    recipients?: Set<AppSub>,
  ): Promise<Sent> {
    const { createdAt, token } = s
    const r = await this.native.send(
      s,
      alert,
      timeoutMs,
      () => this.subs.get(s.deviceId) === s && (!recipients || recipients.has(s)),
    )
    if (r.kind === 'gone') {
      // The phone may have registered again while this was on its way.
      if (this.subs.get(s.deviceId) === s && s.createdAt === createdAt && s.token === token) {
        if (r.invalidatedAt !== undefined && createdAt > r.invalidatedAt) return r
        this.o.log(`app notification registration expired, deleting it (${s.platform})`)
        this.unsubscribe(s.deviceId)
      }
    } else if (r.kind === 'failed') this.o.log(`could not send app notification (${s.platform}): ${r.why}`)
    return r
  }

  private async one(s: WebSub, alert: Alert, timeoutMs: number): Promise<Sent> {
    const failed: Sent = { kind: 'failed', why: 'Could not send the test notification. Try again later.' }
    await this.ready
    if (!this.keys) return failed
    const host = new URL(s.endpoint).host
    try {
      const body = encryptPayload(Buffer.from(pushPayload(alert, s.lang)), s.keys)
      const urgent =
        alert.kind === 'approval' || alert.kind === 'needsYou' || alert.kind === 'inbox' || alert.kind === 'test'
      let timer: ReturnType<typeof setTimeout> | undefined
      // Also set a time limit so a fetch that ignores the signal does not block. Clear the timer when done.
      const res = await Promise.race([
        this.fetch(s.endpoint, {
          method: 'POST',
          headers: {
            authorization: vapidAuth(s.endpoint, this.keys, SUBJECT, Math.floor(this.now() / 1000)),
            'content-encoding': 'aes128gcm',
            'content-type': 'application/octet-stream',
            ttl: '3600',
            urgency: urgent ? 'high' : 'normal',
          },
          body: new Uint8Array(body),
          signal: AbortSignal.timeout(timeoutMs),
          redirect: 'error',
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('timed out')), timeoutMs)
        }),
      ]).finally(() => clearTimeout(timer))
      if (res.status === 404 || res.status === 410) {
        this.o.log(`push subscription expired, deleting it (${host})`)
        // If the same device subscribed anew meanwhile, keep that one.
        const now = this.subs.get(s.deviceId)
        if (now && !isApp(now) && now.endpoint === s.endpoint) this.unsubscribe(s.deviceId)
        return { kind: 'gone' }
      }
      if (res.ok) return { kind: 'ok' }
      this.o.log(`could not send push (${host}): HTTP ${res.status}`)
    } catch (e) {
      this.o.log(`could not send push (${host}): ${e instanceof Error ? e.message : String(e)}`)
    }
    return failed
  }
}

/** Push routes for phones only. deviceOf is the device id found from the device cookie (always present, since this is after authentication). */
export function mountPushRoutes(app: Hono, push: PushService, deviceOf: (c: Context) => string): void {
  app.get('/api/v1/push', (c) => c.json(push.status(deviceOf(c))))
  app.post('/api/v1/push/subscribe', async (c) => {
    const body = PushSubscribeInput.safeParse(await c.req.json().catch(() => null))
    if (!body.success)
      return c.json(
        { code: 'bad_request', message: 'The push subscription is not in the right format.' } satisfies ApiError,
        400,
      )
    push.subscribe(deviceOf(c), body.data)
    return c.json(push.status(deviceOf(c)))
  })
  app.delete('/api/v1/push/subscribe', (c) => {
    push.unsubscribe(deviceOf(c))
    return c.json(push.status(deviceOf(c)))
  })
  // The phone app. Kept at a different address from web push, so older servers show a 404.
  app.get('/api/v1/push/app', (c) => c.json(push.appStatus(deviceOf(c))))
  app.post('/api/v1/push/app', async (c) => {
    const body = AppPushInput.safeParse(await c.req.json().catch(() => null))
    if (!body.success)
      return c.json(
        {
          code: 'bad_request',
          message: 'The app notification registration is not in the right format.',
        } satisfies ApiError,
        400,
      )
    push.subscribe(deviceOf(c), body.data)
    return c.json(push.appStatus(deviceOf(c)))
  })
  app.delete('/api/v1/push/app', (c) => {
    push.unsubscribe(deviceOf(c))
    return c.json(push.appStatus(deviceOf(c)))
  })
  function result(c: Context, r: Sent | undefined) {
    if (!r)
      return c.json(
        { code: 'bad_request', message: 'Notifications are not turned on for this device.' } satisfies ApiError,
        400,
      )
    if (r.kind === 'ok') return c.json({ ok: true })
    const message =
      r.kind === 'gone' ? "The phone's notification address no longer works. Turn notifications on again." : r.why
    return c.json({ code: 'push_failed', message } satisfies ApiError, 502)
  }
  app.post('/api/v1/push/app/test', async (c) => result(c, await push.testApp(deviceOf(c))))
  app.post('/api/v1/push/test', async (c) => result(c, await push.testWeb(deviceOf(c))))
}
