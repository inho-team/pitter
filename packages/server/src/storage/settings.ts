import type { ChannelSnapshot } from '@pitter/protocol'
import { channelKey, channelsAt } from './replica-channels.js'
import type { DatabaseSync } from 'node:sqlite'
import type { Store } from './types.js'
const receiptKey = "key GLOB 'agent.send.*' AND length(key) = 75 AND substr(key, 12) NOT GLOB '*[^0-9a-f]*'"

export function settings(
  db: DatabaseSync,
  sync?: Store['replica'],
): Pick<Store, 'getSetting' | 'setSetting' | 'pruneSendReceipts'> {
  return {
    pruneSendReceipts(cutoff, active, startupTime) {
      // Legacy strings have no trustworthy age. Start their window once, on upgrade.
      if (startupTime !== undefined) {
        db.prepare(
          `UPDATE settings SET value = json_object('status', json_extract(value, '$'), 'updatedAt', ?)
          WHERE ${receiptKey} AND value IN ('"done"', '"pending"', '"refused"')`,
        ).run(startupTime)
      }
      db.prepare(
        `DELETE FROM settings WHERE ${receiptKey}
        AND json_valid(value) AND json_extract(value, '$.status') IN ('done', 'pending', 'refused')
        AND json_extract(value, '$.updatedAt') <= ?
        AND key NOT IN (SELECT value FROM json_each(?))`,
      ).run(cutoff, JSON.stringify(active))
    },
    getSetting: <T>(key: string, fallback: T): T => {
      if (sync && key === channelKey) return channelsAt(db) as T
      const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
      return r ? (JSON.parse(r.value) as T) : fallback
    },
    setSetting: (key, value) => {
      if (sync && key === channelKey) return sync.localChannels(value as ChannelSnapshot)
      db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, JSON.stringify(value))
    },
  }
}
