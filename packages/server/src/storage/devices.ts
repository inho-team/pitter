import type { DatabaseSync } from 'node:sqlite'
import type { Store } from './types.js'
import type { DeviceSummary } from '@pitter/protocol'
// Kept beside the registration, outside the exported device list and user preferences.
export const deviceRestriction = (id: string) => 'device.restricted.' + id
export const deviceThumbprint = (id: string) => 'device.jkt.' + id
export function devices(
  db: DatabaseSync,
  tables: Pick<Store, 'deviceLocks' | 'pushSubscriptions'>,
  tx: Pick<Store, 'transaction'>,
): Pick<Store, 'saveDevice' | 'findDeviceByHash' | 'touchDevice' | 'listDevices' | 'deleteDevice'> {
  type DeviceRow = { id: string; name: string; created_at: number; last_seen_at: number | null }
  const device = (r: DeviceRow): DeviceSummary => ({
    id: r.id,
    name: r.name,
    createdAt: r.created_at,
    ...(r.last_seen_at !== null ? { lastSeenAt: r.last_seen_at } : {}),
  })
  return {
    saveDevice: (d) => {
      db.prepare('INSERT INTO devices (id, name, token_hash, created_at) VALUES (?, ?, ?, ?)').run(
        d.id,
        d.name,
        d.tokenHash,
        d.createdAt,
      )
    },
    findDeviceByHash: (h) => {
      const r = db.prepare('SELECT id, name, created_at, last_seen_at FROM devices WHERE token_hash = ?').get(h) as
        DeviceRow | undefined
      return r ? device(r) : undefined
    },
    touchDevice: (id, at) => {
      db.prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?').run(at, id)
    },
    listDevices: () =>
      (
        db.prepare('SELECT id, name, created_at, last_seen_at FROM devices ORDER BY created_at').all() as DeviceRow[]
      ).map(device),
    deleteDevice: (id) => {
      const remove = () => {
        db.prepare('DELETE FROM settings WHERE key=?').run(deviceThumbprint(id))
        db.prepare('DELETE FROM settings WHERE key=?').run(deviceRestriction(id))
        tables.deviceLocks.delete(id)
        tables.pushSubscriptions.delete(id)
        db.prepare('DELETE FROM devices WHERE id = ?').run(id)
      }
      if (db.isTransaction) remove()
      else
        tx.transaction(() => {
          remove()
        })
    },
  }
}
