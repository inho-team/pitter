import type { Alert, AppPushInput } from '@pitter/protocol'
import { pushJson, pushKeys } from './push-content.js'
import { notificationChannel } from '@pitter/protocol'
import { createPrivateKey, sign, type KeyObject } from 'node:crypto'
import { readdirSync, readFileSync } from '../diagnostics/sync-fs.js'
import { connect, type ClientHttp2Session } from 'node:http2'
import { join } from 'node:path'
import * as z from 'zod'

/** The phone app's identifier. APNs uses it to tell which app a notification is for. */
const TOPIC = 'dev.pitter.mobile'
const APNS = { production: 'https://api.push.apple.com', sandbox: 'https://api.sandbox.push.apple.com' } as const
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
/** Apple refuses tokens renewed more often than every 20 minutes or used for more than an hour. */
const JWT_MS = 40 * 60_000
const RETRY_DELAYS_MS = [1000, 2000, 4000]
const MAX_RETRY_WAIT_MS = 60_000
const PUSH_TTL_MS = 5 * 60_000
const expired = { kind: 'failed', why: 'Notification expired' } as const

export type AppSub = AppPushInput & { deviceId: string; createdAt: number }
/** APNs reports invalidation in epoch milliseconds. A newer registration can reuse the token. */
export type Sent = { kind: 'ok' } | { kind: 'gone'; invalidatedAt?: number } | { kind: 'failed'; why: string }

type AppleKey = { keyId: string; teamId: string; key: KeyObject }
const ServiceAccount = z.object({
  project_id: z.string().regex(/^[a-z0-9:.-]+$/),
  client_email: z.string().min(1),
  private_key: z.string().min(1),
})
type FirebaseKey = { project: string; email: string; key: KeyObject }
type GoogleToken = { id: string; token: string; until: number }

export type Post = (
  url: string,
  headers: Record<string, string>,
  body: string,
  timeoutMs: number,
) => Promise<{ status: number; body: string; retryAfter?: string }>

export type NativePushOptions = {
  approvalPending?: (id: string) => boolean
  /**
   * Folder for the keys issued by the user.
   * AuthKey_<key ID>.p8 (the name as received from Apple), apple-team.txt (team ID), firebase.json (service account key).
   */
  keyDir: string
  /** APNs (HTTP/2). Replaced in tests. */
  apns?: Post
  fetch?: typeof globalThis.fetch
  now(): number
}

/** Reads the keys in the folder. undefined if missing, an error if present but unusable. Key contents are left out of errors. */
export function readAppleKey(dir: string): AppleKey | undefined {
  const name = list(dir).find((f) => /^AuthKey_[A-Z0-9]{10}\.p8$/.test(f))
  if (!name) return undefined
  const teamId = read(join(dir, 'apple-team.txt'))?.trim() ?? ''
  if (!/^[A-Z0-9]{10}$/.test(teamId)) throw new Error('apple-team.txt has no 10-character team ID')
  return { keyId: name.slice(8, 18), teamId, key: privateKey(read(join(dir, name)) ?? '', name) }
}

export function readFirebaseKey(dir: string): FirebaseKey | undefined {
  const raw = read(join(dir, 'firebase.json'))
  if (raw === undefined) return undefined
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    json = undefined
  }
  const v = ServiceAccount.safeParse(json)
  if (!v.success) throw new Error('firebase.json is not a service account key')
  return {
    project: v.data.project_id,
    email: v.data.client_email,
    key: privateKey(v.data.private_key, 'firebase.json'),
  }
}

const list = (dir: string): string[] => {
  try {
    return readdirSync(dir).sort()
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw e
  }
}
const read = (path: string): string | undefined => {
  try {
    return readFileSync(path, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw e
  }
}
function privateKey(pem: string, name: string): KeyObject {
  try {
    return createPrivateKey(pem)
  } catch {
    throw new Error(`could not read the ${name} key`)
  }
}

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url')
function jwt(header: object, claims: object, key: KeyObject): string {
  const text = `${b64(header)}.${b64(claims)}`
  // ES256 uses a signature with r and s joined. RSA ignores this setting.
  return `${text}.${sign('sha256', Buffer.from(text), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`
}

export type NativeAlert = Alert & { notificationId?: string }

export type NativeDismiss = { kind: 'dismiss'; notificationId: string }
type NativeMessage = NativeAlert | NativeDismiss

function dismissData({ kind, notificationId }: NativeDismiss) {
  if (!notificationId.trim()) throw new Error('Missing notification ID')
  return { kind, notificationId }
}

function silentJson(payload: object) {
  const json = JSON.stringify(payload)
  if (Buffer.byteLength(json) > 4096) throw new Error('Notification exceeds the payload limit')
  return json
}

function checksData({ checksTarget, context, level }: Alert) {
  if (!checksTarget) return {}
  return { checksTarget, ...(context?.pr && level !== 'minimal' ? { prNumber: String(context.pr.number) } : {}) }
}

/** Where the app opens when a notification is pressed. FCM takes only strings, so all are strings. The id has meaning only on this computer. */
export function alertData(a: NativeAlert): Record<string, string> {
  if (a.kind === 'approval') return { kind: a.kind, approvalId: a.approvalId ?? '' }
  if (a.kind === 'phone' && a.assistant) return { kind: a.kind, assistant: a.assistant }
  if (a.kind === 'bell' && a.terminal)
    return { kind: a.kind, terminalHostId: a.terminal.hostId, terminalId: a.terminal.terminalId }
  const session = a.session ?? a.chat
  return {
    kind: a.kind,
    ...((a.kind === 'needsYou' || a.kind === 'workDone') && a.notificationId
      ? { notificationId: a.notificationId }
      : {}),
    ...(session && a.askId
      ? { askId: a.askId, ...(a.revision !== undefined ? { revision: String(a.revision) } : {}) }
      : {}),
    ...(session && a.turnId ? { turnId: a.turnId } : {}),
    ...(session ? { hostId: session.hostId, sessionId: session.sessionId } : {}),
    ...(a.computerAskId ? { computerAskId: a.computerAskId } : {}),
    ...checksData(a),
    ...(a.space ? { space: a.space } : {}),
    ...(a.run ? { run: a.run } : {}),
  }
}

const isUrgent = (a: Alert) => a.kind === 'approval' || a.kind === 'needsYou' || a.kind === 'inbox' || a.kind === 'test'

function retryAfterMs(header: string | null | undefined, now: number): number {
  const value = header?.trim() ?? ''
  if (/^\d+$/.test(value)) return Number(value) * 1000
  if (!/^[A-Za-z]/.test(value)) return 0
  const date = Date.parse(value)
  return Number.isFinite(date) ? date - now : 0
}

function delivery(now: () => number, valid: () => boolean, ttl: number) {
  const expiresAt = now() + ttl
  const remaining = () => (valid() ? expiresAt - now() : 0)
  let retries = 0
  const retry = async (status: number, retryAfter?: string | null): Promise<boolean> => {
    if (status !== 429 && (status < 500 || status >= 600)) return false
    const backoff = RETRY_DELAYS_MS[retries]
    if (backoff === undefined) return false
    const delay = Math.max(backoff, retryAfterMs(retryAfter, now()))
    if (delay > MAX_RETRY_WAIT_MS || delay >= remaining()) return false
    retries++
    await new Promise<void>((resolve) => {
      setTimeout(resolve, delay).unref()
    })
    return remaining() > 0
  }
  return { expiresAt, remaining, retry, ttl }
}

type Delivery = ReturnType<typeof delivery>

export class NativePush {
  private apple: { id: string; token: string; at: number } | undefined
  private google: GoogleToken | undefined
  private readonly apns: Post
  private readonly fetch: typeof globalThis.fetch

  constructor(private readonly o: NativePushOptions) {
    this.apns = o.apns ?? postHttp2
    this.fetch = o.fetch ?? globalThis.fetch
  }

  /** Whether this computer can send to that kind of phone. */
  ready(platform: AppPushInput['platform']): boolean {
    try {
      return !!(platform === 'ios' ? readAppleKey(this.o.keyDir) : readFirebaseKey(this.o.keyDir))
    } catch {
      return false
    }
  }

  async send(s: AppSub, a: NativeMessage, timeoutMs: number, current = () => true): Promise<Sent> {
    try {
      const id = a.kind === 'approval' ? a.approvalId : undefined
      const attempt = delivery(
        () => this.o.now(),
        () => current() && (!id || this.o.approvalPending?.(id) !== false),
        a.kind === 'approval' ? 600_000 : PUSH_TTL_MS,
      )
      return await (s.platform === 'ios'
        ? this.toApple(s, a, timeoutMs, attempt)
        : this.toGoogle(s, a, timeoutMs, attempt))
    } catch (e) {
      return { kind: 'failed', why: e instanceof Error ? e.message : String(e) }
    }
  }

  private async toApple(s: AppSub, a: NativeMessage, timeoutMs: number, attempt: Delivery): Promise<Sent> {
    const k = readAppleKey(this.o.keyDir)
    if (!k) return { kind: 'failed', why: 'there is no APNs key' }
    const headers = {
      authorization: `bearer ${this.appleToken(k)}`,
      'apns-topic': TOPIC,
      'apns-push-type': a.kind === 'dismiss' ? 'background' : 'alert',
      'apns-priority': a.kind !== 'dismiss' && isUrgent(a) ? '10' : '5',
      'apns-expiration': String(Math.floor(attempt.expiresAt / 1000)),
      ...(a.kind === 'dismiss' ? {} : { 'apns-collapse-id': pushKeys(a).collapseId }),
    }
    const body =
      a.kind === 'dismiss'
        ? silentJson({ aps: { 'content-available': 1 }, body: dismissData(a) })
        : pushJson(a, s.lang, (alert) => ({
            aps: {
              ...(a.kind === 'approval' ? { category: a.quick ? 'approvalOnce' : 'approval' } : {}),
              alert,
              sound: 'default',
              'thread-id': pushKeys(a).threadId,
            },
            // expo-notifications passes what is under body to the app.
            body: alertData(a),
          }))
    // A token from a development install works only on the test server. The app cannot reliably tell which it is, so try them in turn.
    for (const host of [APNS.production, APNS.sandbox]) {
      const url = `${host}/3/device/${s.token}`
      while (true) {
        if (attempt.remaining() <= 0) return expired
        let r
        try {
          r = await this.apns(url, headers, body, Math.min(timeoutMs, attempt.remaining()))
        } catch (error) {
          if (await attempt.retry(503)) continue
          throw error
        }
        if (await attempt.retry(r.status, r.retryAfter)) continue
        const result = appleResult(r.status, r.body)
        if (result) return result
        break
      }
    }
    return { kind: 'gone' }
  }

  private appleToken(k: AppleKey): string {
    const id = `${k.teamId}/${k.keyId}`
    const now = this.o.now()
    if (!this.apple || this.apple.id !== id || now - this.apple.at >= JWT_MS)
      this.apple = {
        id,
        at: now,
        token: jwt({ alg: 'ES256', kid: k.keyId }, { iss: k.teamId, iat: Math.floor(now / 1000) }, k.key),
      }
    return this.apple.token
  }

  private async toGoogle(s: AppSub, a: NativeMessage, timeoutMs: number, attempt: Delivery): Promise<Sent> {
    const k = readFirebaseKey(this.o.keyDir)
    if (!k) return { kind: 'failed', why: 'there is no Firebase key' }
    const limit = 4096
    const payload = (seconds: number) => {
      if (a.kind === 'dismiss') {
        return silentJson({
          message: { token: s.token, data: dismissData(a), android: { priority: 'NORMAL', ttl: `${seconds}s` } },
        })
      }
      const data = alertData(a)
      return pushJson(
        a,
        s.lang,
        (notification) => {
          const message = {
            token: s.token,
            notification,
            data,
            android: {
              priority: isUrgent(a) ? 'HIGH' : 'NORMAL',
              ttl: `${seconds}s`,
              notification: { tag: pushKeys(a).collapseId, channel_id: notificationChannel(a.kind) },
            },
          }
          return { message }
        },
        limit,
      )
    }
    // Validate the largest payload before requesting an access token.
    const initial = payload(attempt.ttl / 1000)
    const url = `https://fcm.googleapis.com/v1/projects/${k.project}/messages:send`
    let refreshed = false
    while (true) {
      if (attempt.remaining() <= 0) return expired
      let token
      try {
        token = await this.googleToken(k, Math.min(timeoutMs, attempt.remaining()))
      } catch (error) {
        if (error instanceof AuthFailure && (await attempt.retry(error.status, error.retryAfter))) continue
        throw error
      }
      const remaining = attempt.remaining()
      const seconds = Math.floor(remaining / 1000)
      if (remaining <= 0) return expired
      let r
      try {
        r = await this.fetch(url, {
          method: 'POST',
          headers: { authorization: `Bearer ${token.token}`, 'content-type': 'application/json' },
          body: seconds === attempt.ttl / 1000 ? initial : payload(seconds),
          signal: AbortSignal.timeout(Math.min(timeoutMs, remaining)),
          redirect: 'error',
        })
      } catch (error) {
        if (await attempt.retry(503)) continue
        throw error
      }
      if (r.ok) return { kind: 'ok' }
      if (r.status === 404 && isUnregistered(await r.text())) return { kind: 'gone' }
      if (r.status !== 404) await r.body?.cancel().catch(() => {})
      if (r.status === 401) {
        if (this.google === token) this.google = undefined
        if (!refreshed) {
          refreshed = true
          continue
        }
      }
      if (!(await attempt.retry(r.status, r.headers.get('Retry-After'))))
        return { kind: 'failed', why: `FCM HTTP ${r.status}` }
    }
  }

  private async googleToken(k: FirebaseKey, timeoutMs: number): Promise<GoogleToken> {
    const id = `${k.project}/${k.email}`
    const now = this.o.now()
    if (this.google?.id === id && now < this.google.until) return this.google
    const iat = Math.floor(now / 1000)
    const scope = 'https://www.googleapis.com/auth/firebase.messaging'
    const assertion = jwt(
      { alg: 'RS256', typ: 'JWT' },
      { iss: k.email, scope, aud: TOKEN_URL, iat, exp: iat + 3600 },
      k.key,
    )
    let r
    try {
      r = await this.fetch(TOKEN_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'error',
      })
    } catch {
      throw new AuthFailure(503, null)
    }
    if (!r.ok) throw new AuthFailure(r.status, r.headers.get('Retry-After'))
    const v = z.object({ access_token: z.string().min(1), expires_in: z.number() }).safeParse(await r.json())
    if (!v.success) throw new Error('unexpected Google authentication response')
    this.google = { id, token: v.data.access_token, until: now + (v.data.expires_in - 300) * 1000 }
    return this.google
  }
}

class AuthFailure extends Error {
  constructor(
    readonly status: number,
    readonly retryAfter: string | null,
  ) {
    super(`Google authentication HTTP ${status}`)
  }
}

function isUnregistered(body: string): boolean {
  try {
    const data = JSON.parse(body) as {
      errorCode?: unknown
      error?: { details?: unknown }
    }
    if (data.error === undefined) return data.errorCode === 'UNREGISTERED'
    const details = data.error?.details
    return (
      Array.isArray(details) &&
      details.some(
        (d) => d?.['@type'] === 'type.googleapis.com/google.firebase.fcm.v1.FcmError' && d.errorCode === 'UNREGISTERED',
      )
    )
  } catch {
    return false
  }
}

/** Only BadDeviceToken warrants trying the other APNs environment. */
function appleResult(status: number, body: string): Sent | undefined {
  if (status === 200) return { kind: 'ok' }
  const { reason, invalidatedAt } = appleError(body)
  if (status === 410) return invalidatedAt === undefined ? { kind: 'gone' } : { kind: 'gone', invalidatedAt }
  if (status === 400 && reason === 'Unregistered') return { kind: 'gone' }
  if (status === 400 && reason === 'BadDeviceToken') return undefined
  return { kind: 'failed', why: `APNs HTTP ${status}${reason ? ` ${reason}` : ''}` }
}

function appleError(body: string): { reason: string; invalidatedAt?: number } {
  try {
    const v = JSON.parse(body) as { reason?: unknown; timestamp?: unknown }
    const reason = typeof v.reason === 'string' ? v.reason.slice(0, 60) : ''
    if (typeof v.timestamp === 'number' && Number.isSafeInteger(v.timestamp) && v.timestamp >= 0)
      return { reason, invalidatedAt: v.timestamp }
    return { reason }
  } catch {
    return { reason: '' }
  }
}

const sessions = new Map<string, ClientHttp2Session>()

function appleSession(origin: string) {
  const existing = sessions.get(origin)
  if (existing && !existing.closed && !existing.destroyed) return existing
  const session = connect(origin)
  sessions.set(origin, session)
  const forget = () => {
    if (sessions.get(origin) === session) sessions.delete(origin)
  }
  session.once('close', forget)
  session.on('error', forget)
  session.once('goaway', () => {
    forget()
    session.close()
  })
  session.setTimeout(60_000, () => session.close())
  session.unref()
  return session
}

/** APNs accepts only HTTP/2. Node's fetch is HTTP/1.1, so send it separately. */
export const postHttp2: Post = (url, headers, body, timeoutMs) =>
  new Promise((resolve, reject) => {
    const { origin, pathname } = new URL(url)
    const session = appleSession(origin)
    const req = session.request({ ...headers, ':method': 'POST', ':path': pathname })
    const timer = setTimeout(() => req.destroy(new Error('APNs timed out')), timeoutMs)
    req.on('error', reject)
    req.once('close', () => {
      clearTimeout(timer)
      reject(new Error('APNs stream closed without a response'))
    })
    let status = 0
    let text = ''
    let retryAfter: string | undefined
    req.setEncoding('utf8')
    req.on('response', (h) => {
      status = Number(h[':status'] ?? 0)
      const header = h['retry-after']
      if (typeof header === 'string') retryAfter = header
    })
    req.on('data', (d: string) => (text += d))
    req.on('end', () => {
      clearTimeout(timer)
      if (req.rstCode) return reject(new Error('APNs stream reset'))
      if (status) resolve({ status, body: text, ...(retryAfter === undefined ? {} : { retryAfter }) })
      else reject(new Error('APNs did not answer'))
    })
    req.end(body)
  })
