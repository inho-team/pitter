import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { DeviceSummary } from '@pitter/protocol'
import { ClaimRefused, OneTimeCodes } from '../shared/one-time-codes.js'
import { deviceRestriction, deviceThumbprint } from '../storage/devices.js'
import { savedOr } from '../storage/settings.js'
import type { Store } from '../storage/store.js'

export { ClaimRefused }

const hash = (token: string) => createHash('sha256').update(token).digest('hex')

/**
 * Phone registration (design 6.2). The desktop shows a one-time code, and the phone gets a device token with it.
 * Only the token's SHA-256 is stored. Revoking emits 'revoked' so open connections are cut.
 */
export class RemoteAccess extends EventEmitter {
  private readonly codes = new OneTimeCodes<true>()

  private readonly restrictions = new Map<string, boolean>()
  constructor(private readonly store: Store) {
    super()
    // Registrations predating profiles retain their original access.
    // A saved permission that cannot be read keeps the phone restricted.
    for (const { id } of store.listDevices())
      this.restrictions.set(id, savedOr<unknown>(store, deviceRestriction(id), false, true) !== false)
  }

  createCode(): { code: string; expiresAt: number } {
    return this.codes.create(true)
  }

  sharePhoneCode() {
    const offer = this.createCode()
    return { ...offer, live: () => this.codes.has(offer.code), cancel: () => this.codes.cancel(offer.code) }
  }

  claim(code: string, name: string, jkt?: string, source?: string): { token: string; device: DeviceSummary } {
    if (!this.codes.take(code, source, jkt))
      throw new ClaimRefused('The code is wrong or has expired. Show a new code on the desktop.')
    const token = randomBytes(32).toString('base64url')
    const device: DeviceSummary = { id: randomUUID(), name, createdAt: Date.now(), restricted: true }
    this.store.transaction(() => {
      this.store.saveDevice({ ...device, tokenHash: hash(token) })
      this.store.setSetting(deviceRestriction(device.id), true)
      if (jkt) this.store.setSetting(deviceThumbprint(device.id), jkt)
    })
    this.restrictions.set(device.id, true)
    this.emit('changed')
    return { token, device }
  }

  verify(token: string | undefined, jkt?: string): DeviceSummary | undefined {
    if (!token || !jkt) return undefined
    const d = this.store.findDeviceByHash(hash(token))
    if (!d) return
    const key = deviceThumbprint(d.id)
    const bound = savedOr<unknown>(this.store, key, undefined, null)
    if (bound !== undefined && bound !== jkt) return
    if (Date.now() - (d.lastSeenAt ?? d.createdAt) >= 30 * 86400000) {
      this.revoke(d.id)
      return
    }
    // A registration from before key binding upgrades in place without a new pairing code.
    if (bound === undefined) this.store.setSetting(key, jkt)
    this.store.touchDevice(d.id, Date.now())
    return d
  }

  list(): DeviceSummary[] {
    return this.store.listDevices().map((d) => ({ ...d, restricted: this.restrictions.get(d.id) ?? true }))
  }

  canExecute(id: string, unlocked: boolean) {
    const restricted = this.restrictions.get(id)
    return restricted === false || (restricted === true && unlocked)
  }

  restrict(id: string, restricted: boolean) {
    if (!this.restrictions.has(id)) return false
    this.store.setSetting(deviceRestriction(id), restricted)
    this.restrictions.set(id, restricted)
    this.emit('changed')
    return true
  }

  revoke(id: string): void {
    this.store.deleteDevice(id)
    this.restrictions.delete(id)
    this.emit('revoked', id)
    this.emit('changed')
  }
}

export function watchDevices(
  remote: RemoteAccess,
  device: boolean,
  send: (message: import('@pitter/protocol').RemoteServerMessage) => void,
) {
  // Device sockets have no admin unlock. They must fetch the list through the locked route.
  const changed = () => send({ v: 1, type: 'devices.changed', devices: device ? [] : remote.list() })
  remote.on('changed', changed)
  return () => remote.off('changed', changed)
}
