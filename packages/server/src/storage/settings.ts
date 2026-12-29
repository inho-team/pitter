import type { ChannelSnapshot } from '@pitter/protocol'
import { channelKey, channelsAt } from './replica-channels.js'
import type { DatabaseSync } from 'node:sqlite'
import type { Store } from './types.js'
export function settings(db: DatabaseSync, sync?: Store['replica']): Pick<Store, 'getSetting' | 'setSetting'> {
  return {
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
