import { channelKey } from './replica-channels.js'
import type { DatabaseSync } from 'node:sqlite'
import type { Store } from './types.js'
export function settings(db: DatabaseSync, sync?: Store['replica']): Pick<Store, 'getSetting' | 'setSetting'> {
  return {
    getSetting: <T>(key: string, fallback: T): T => {
      const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
      return r ? (JSON.parse(r.value) as T) : fallback
    },
    setSetting: (key, value) => {
      const json = JSON.stringify(value)
      const save = () => {
        db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, json)
      }
      if (sync && key === channelKey) sync.localChannels(JSON.parse(json), save)
      else save()
    },
  }
}
