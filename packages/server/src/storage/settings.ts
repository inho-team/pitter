import type { ChannelSnapshot } from '@pitter/protocol'
import { channelKey, channelsAt } from './replica-channels.js'
import type { DatabaseSync } from 'node:sqlite'
import type { Store } from './types.js'

/** A saved value that is not valid JSON. JSON.parse quotes the text it failed on, so its own message is not passed on. */
export class SettingUnreadable extends Error {
  constructor(readonly key: string) {
    super('A saved setting could not be read. Choose it again in Settings.')
  }
}

type Reader = { getSetting<T>(key: string, fallback: T): T }

/** Reads a setting that decides access. The caller says what damage means, so it cannot pass for a missing value. */
export function savedOr<T>(store: Reader, key: string, missing: T, unreadable: T): T {
  try {
    return store.getSetting(key, missing)
  } catch (e) {
    if (e instanceof SettingUnreadable) return unreadable
    throw e
  }
}

/** A switch that opens something. Only a saved true turns it on. */
export const isOn = (store: Reader, key: string) => savedOr<unknown>(store, key, false, false) === true

const receiptKey = "key GLOB 'agent.send.*' AND length(key) = 75 AND substr(key, 12) NOT GLOB '*[^0-9a-f]*'"

export function settings(db: DatabaseSync, sync?: Store['replica']): Pick<Store, 'getSetting' | 'setSetting'> {
  // Only previous versions wrote these receipts. Keep their 30-day recovery window across upgrades.
  const now = Date.now()
  db.prepare(
    `UPDATE settings SET value = json_object('status', json_extract(value, '$'), 'updatedAt', ?)
     WHERE ${receiptKey} AND value IN ('"done"', '"pending"', '"refused"')`,
  ).run(now)
  db.prepare(
    `DELETE FROM settings WHERE ${receiptKey}
     AND json_valid(value) AND json_extract(value, '$.status') IN ('done', 'pending', 'refused')
     AND json_extract(value, '$.updatedAt') <= ?`,
  ).run(now - 30 * 24 * 60 * 60 * 1000)
  return {
    getSetting: <T>(key: string, fallback: T): T => {
      try {
        if (sync && key === channelKey) return channelsAt(db) as T
        const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
        return r ? (JSON.parse(r.value) as T) : fallback
      } catch (e) {
        if (e instanceof SyntaxError) throw new SettingUnreadable(key)
        throw e
      }
    },
    setSetting: (key, value) => {
      if (sync && key === channelKey) return sync.localChannels(value as ChannelSnapshot)
      db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, JSON.stringify(value))
    },
  }
}
