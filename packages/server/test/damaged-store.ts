import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { onTestFinished } from 'vitest'
import { openStore } from '../src/storage/store.js'

/** Distinctive text inside damaged values. No error may repeat it. */
export const LEAK = 'do-not-repeat'
export const BROKEN = `{"${LEAK}`

/** A store whose rows can be damaged the way a bad write, or a newer version, would leave them. */
export function damagedStore() {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-damaged-'))
  const store = openStore(dir)
  const db = new DatabaseSync(join(dir, 'pitter.db'))
  onTestFinished(() => {
    db.close()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return {
    dir,
    store,
    setting(key: string, text: string) {
      db.prepare('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)').run(key, text)
    },
    row(table: 'computer_app_policies' | 'cli_devices' | 'device_locks', id: string, text: string) {
      db.prepare(`INSERT OR REPLACE INTO ${table}(id,value,created_at) VALUES(?,?,1)`).run(id, text)
    },
  }
}
