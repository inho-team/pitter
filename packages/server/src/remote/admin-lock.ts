import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import * as z from 'zod'
import {
  UNLOCK_MS,
  type AdminLockStatus,
  type PasskeyAssertion,
  type PasskeyCreated,
  type PasskeyOptions,
  type Unlocked,
  type UnlockStatus,
} from '@pitter/protocol'
import { LockRefused, verifyAssertion, verifyCreated, type Expected, type Passkey } from './passkey.js'
import type { RemoteAccess } from './remote.js'
import { savedOr } from '../storage/settings.js'
import type { Store } from '../storage/store.js'

const MAX_WRONG = 5
const PIN_KEY = 'adminPin'

/** How long a passkey challenge can be used. */
const CHALLENGE_MS = 5 * 60_000

type Asked = { kind: 'create' | 'get'; challenge: string; origin: string; expiresAt: number }
const SavedPin = z.object({ salt: z.string().min(1), hash: z.string().min(1) })
type SavedPin = z.infer<typeof SavedPin>
type DeviceLock = { id: string; fails: number; passkeys: Passkey[] }

const derive = promisify(scrypt) as (pin: string, salt: Buffer, length: number) => Promise<Buffer>
const digest = (token: string) => createHash('sha256').update(token).digest('hex')

/**
 * Extra lock for remote admin (design: remote parity, section 7). A registered device that opens it with a PIN or passkey can use the admin API for 10 minutes.
 * Only the PIN's hash is stored. The unlocked state is only in memory, so quitting the app locks it again.
 */
export class AdminLock {
  private readonly unlocked = new Map<string, { deviceId: string; expiresAt: number; driveState?: 'open' | 'closed' }>()
  /** The one passkey challenge last issued per device. */
  private readonly asked = new Map<string, Asked>()
  /** The PIN was changed or removed, so all open locks closed again. */
  onReset: () => void = () => {}

  constructor(
    private readonly store: Store,
    private readonly remote: RemoteAccess,
    private readonly now: () => number = Date.now,
  ) {
    remote.on('revoked', (id: string) => {
      this.lock(id)
      this.asked.delete(id)
    })
  }

  async setPin(pin: string, currentPin?: string): Promise<void> {
    const saved = this.readPin()
    const wrongPin = () => new LockRefused('pin_wrong', 'Check your current PIN and try again.')
    if (saved) {
      if (!currentPin) throw wrongPin()
      const current = await derive(currentPin, Buffer.from(saved.salt, 'base64'), 32)
      if (!timingSafeEqual(current, Buffer.from(saved.hash, 'base64'))) throw wrongPin()
    }
    const salt = randomBytes(16)
    const hash = await derive(pin, salt, 32)
    this.store.transaction(() => {
      // Another request may have set, changed or removed the PIN while scrypt ran.
      if (this.pin()?.hash !== saved?.hash) throw wrongPin()
      this.store.setSetting(PIN_KEY, {
        salt: salt.toString('base64'),
        hash: hash.toString('base64'),
      } satisfies SavedPin)
      for (const d of this.docs()) this.save({ ...d, fails: 0 })
    })
    this.unlocked.clear()
    this.onReset()
  }

  /** Removes the PIN. Remote admin turns off. */
  clearPin(): void {
    this.store.setSetting(PIN_KEY, null)
    this.unlocked.clear()
    this.onReset()
  }

  /** Unlocks a locked PIN from the Mac window. */
  resetDevice(deviceId: string): void {
    const d = this.find(deviceId)
    if (d) this.save({ ...d, fails: 0 })
  }

  status(): AdminLockStatus {
    return {
      pinSet: this.pin() !== null,
      devices: this.remote.list().map(({ id }) => {
        const d = this.find(id)
        return { id, pinLocked: (d?.fails ?? 0) >= MAX_WRONG, passkeys: d?.passkeys.length ?? 0 }
      }),
    }
  }

  unlockStatus(deviceId: string, rpId?: string): UnlockStatus {
    const d = this.find(deviceId)
    const triesLeft = Math.max(0, MAX_WRONG - (d?.fails ?? 0))
    const pinSet = this.pin() !== null
    return {
      pinSet,
      pinLocked: triesLeft === 0,
      triesLeft,
      passkey: pinSet && !!d?.passkeys.some((k) => k.rpId === rpId),
    }
  }

  async unlockWithPin(deviceId: string, pin: string): Promise<Unlocked> {
    const saved = this.needPin()
    const before = this.find(deviceId) ?? { id: deviceId, fails: 0, passkeys: [] }
    if (before.fails >= MAX_WRONG)
      throw new LockRefused('pin_locked', 'The PIN is locked. Unlock it in Pitter on the server computer.')
    // Count first, so other requests arriving during the check are included.
    this.save({ ...before, fails: before.fails + 1 })
    const hash = await derive(pin, Buffer.from(saved.salt, 'base64'), 32)
    // If the PIN changed or the device was revoked during the check (its record is deleted), do not unlock.
    const after = this.find(deviceId)
    if (!after || this.pin()?.hash !== saved.hash || !timingSafeEqual(hash, Buffer.from(saved.hash, 'base64')))
      throw new LockRefused('pin_wrong', 'The PIN is wrong.')
    this.save({ ...after, fails: 0 })
    return this.open(deviceId)
  }

  /** Issues a challenge to create a passkey (create) or verify one (get). The previous challenge is discarded. */
  passkeyOptions(deviceId: string, origin: string, kind: Asked['kind']): PasskeyOptions {
    this.needPin()
    const challenge = randomBytes(32).toString('base64url')
    this.asked.set(deviceId, { kind, challenge, origin, expiresAt: this.now() + CHALLENGE_MS })
    const rpId = new URL(origin).hostname
    const keys = this.find(deviceId)?.passkeys ?? []
    return { challenge, rpId, ids: keys.filter((k) => k.rpId === rpId).map((k) => k.id) }
  }

  /** Adds a new passkey. The route checks first that the device opened the lock. */
  registerPasskey(deviceId: string, origin: string, r: PasskeyCreated): void {
    const key = verifyCreated(r, this.take(deviceId, origin, 'create'))
    const d = this.find(deviceId)
    // If the PIN was ever opened there is a record. Without one, the device was revoked meanwhile.
    if (!d) throw new LockRefused('passkey_failed', "This device's registration was revoked.")
    this.save({ ...d, passkeys: [...d.passkeys.filter((k) => k.id !== key.id), key] })
  }

  /** Opens the lock with a passkey. Works even on a device whose PIN is locked. */
  unlockWithPasskey(deviceId: string, origin: string, r: PasskeyAssertion): Unlocked {
    const want = this.take(deviceId, origin, 'get')
    const d = this.find(deviceId)
    const key = d?.passkeys.find((k) => k.id === r.id)
    if (!d || !key) throw new LockRefused('passkey_failed', 'This passkey is not registered on this device.')
    const counter = verifyAssertion(r, key, want)
    this.save({ ...d, passkeys: d.passkeys.map((k) => (k === key ? { ...k, counter } : k)) })
    return this.open(deviceId)
  }

  isUnlocked(deviceId: string, token: string | undefined): boolean {
    const u = token === undefined ? undefined : this.unlocked.get(digest(token))
    return !!u && u.deviceId === deviceId && u.expiresAt > this.now()
  }

  /** Each unlock opens Drive once. Other admin tools keep their usual lifetime. */
  openDrive(deviceId: string, token: string | undefined, action: 'open' | 'files' | 'close' = 'open'): boolean {
    if (!token || !this.isUnlocked(deviceId, token)) return false
    const grant = this.unlocked.get(digest(token))!
    if (action === 'files') return grant.driveState === 'open'
    if (action === 'close') {
      grant.driveState = 'closed'
      return true
    }
    if (grant.driveState) return false
    for (const other of this.unlocked.values())
      if (other.deviceId === deviceId && other.driveState === 'open') other.driveState = 'closed'
    grant.driveState = 'open'
    return true
  }

  restrict(id: string, restricted: boolean) {
    if (!this.remote.restrict(id, restricted)) return false
    this.lock(id)
    return true
  }

  lock(deviceId: string): void {
    for (const [k, u] of this.unlocked) if (u.deviceId === deviceId) this.unlocked.delete(k)
  }

  private open(deviceId: string): Unlocked {
    for (const [k, u] of this.unlocked) if (u.expiresAt <= this.now()) this.unlocked.delete(k)
    const token = randomBytes(32).toString('base64url')
    const expiresAt = this.now() + UNLOCK_MS
    this.unlocked.set(digest(token), { deviceId, expiresAt })
    return { token, expiresAt }
  }

  /** Takes out the issued challenge. It is used once, whether right or wrong. */
  private take(deviceId: string, origin: string, kind: Asked['kind']): Expected {
    this.needPin()
    const a = this.asked.get(deviceId)
    this.asked.delete(deviceId)
    if (!a || a.kind !== kind || a.origin !== origin || a.expiresAt <= this.now())
      throw new LockRefused('passkey_failed', 'The time to verify has passed. Try again.')
    return { challenge: a.challenge, origin, rpId: new URL(origin).hostname }
  }

  private needPin(): SavedPin {
    const saved = this.readPin()
    if (!saved) throw new LockRefused('pin_not_set', 'Set the remote admin PIN in Pitter on the server computer first.')
    return saved
  }

  private readPin(): SavedPin | null {
    const saved = this.pin()
    if (saved === undefined)
      throw new LockRefused('pin_wrong', 'The PIN could not be read. Remove it in Pitter on the server computer.')
    return saved
  }

  /** null without a PIN. undefined when one was saved but cannot be read, which must not pass for having none. */
  private pin(): SavedPin | null | undefined {
    const saved = savedOr<unknown>(this.store, PIN_KEY, null, undefined)
    return saved === null ? null : SavedPin.safeParse(saved).data
  }

  private docs(): DeviceLock[] {
    // A count that cannot be read does not give new tries. The user resets it in Pitter on the server computer.
    return (this.store.deviceLocks.list() as DeviceLock[]).map((d) => ({
      id: d.id,
      fails: Number.isSafeInteger(d.fails) && d.fails >= 0 ? d.fails : MAX_WRONG,
      passkeys: Array.isArray(d.passkeys) ? d.passkeys : [],
    }))
  }

  private find(deviceId: string): DeviceLock | undefined {
    return this.docs().find((d) => d.id === deviceId)
  }

  private save(d: DeviceLock): void {
    this.store.deviceLocks.save(d.id, d, 0)
  }
}
