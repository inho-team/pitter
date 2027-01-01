import { channelContext } from './replica-channels.js'
import { replica } from './replica.js'
import { hosts } from './hosts.js'
import { devices } from './devices.js'
import { settings } from './settings.js'
import { repositories } from './repositories.js'
import { migrate, migrationVersion } from './migrations.js'
import { transactions } from './transactions.js'
import {
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  renameSync,
  rmSync,
} from '../diagnostics/sync-fs.js'
import { join } from 'node:path'
import { backupDatabase, checkedDatabase, checkQuarantine } from './recovery.js'
import type { Store } from './types.js'

export type { Store, StoredHost } from './types.js'

/** Copies the DB from when the name was krill to the new name. If there is an unfinished journal it must move too, so SQLite can roll it back. */
function adopt(old: string, file: string): void {
  if (existsSync(file) || !existsSync(old)) return
  // SQLite rebuilds the shared-memory index from the WAL. Remove stale tails from interrupted copies.
  for (const tail of ['-journal', '-wal', '-shm']) {
    rmSync(file + tail, { force: true })
    if (tail !== '-shm' && existsSync(old + tail)) copyFileSync(old + tail, file + tail)
  }
  // The main file is renamed into place last. If it stops midway, the next run copies everything again from the start.
  copyFileSync(old, `${file}.next`)
  renameSync(`${file}.next`, file)
}

/** Pitter's own state (SQLite). File 0600, folder 0700. */
export function openStore(dataDir: string): Store {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  chmodSync(dataDir, 0o700)
  const file = join(dataDir, 'pitter.db')
  if (!existsSync(file)) checkQuarantine(dataDir)
  adopt(join(dataDir, 'krill.db'), file)
  if (!existsSync(file)) closeSync(openSync(file, 'wx', 0o600))
  chmodSync(file, 0o600)
  const db = checkedDatabase(file)
  const tx = transactions(db)
  try {
    const version = migrationVersion(db)
    if (version !== undefined && (version !== 0 || db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get())) {
      backupDatabase(db, file, version)
    }
    tx.transaction(() => {
      migrate(db, version)
    })
    const sync = replica(db, tx)
    const tables = repositories(db, sync)
    return {
      ...hosts(db),
      ...devices(db, tables, tx),
      ...settings(db, sync),
      ...tables,
      replica: sync,
      saveChannels: sync.localChannels,
      channelContext: (msg) => channelContext(db, msg),
      ...tx,
      close: () => db.close(),
    }
  } catch (error) {
    db.close()
    throw error
  }
}
