import { DatabaseSync as NativeDatabaseSync } from 'node:sqlite'
import { enterSyncCall, exitSyncCall } from './sync-calls.js'

export class DatabaseSync extends NativeDatabaseSync {
  override prepare(...args: Parameters<NativeDatabaseSync['prepare']>) {
    const startedAt = enterSyncCall()
    try {
      return super.prepare(...args)
    } finally {
      exitSyncCall(startedAt, 'sqlite', 'DatabaseSync.prepare')
    }
  }

  override exec(...args: Parameters<NativeDatabaseSync['exec']>) {
    const startedAt = enterSyncCall()
    try {
      return super.exec(...args)
    } finally {
      exitSyncCall(startedAt, 'sqlite', 'DatabaseSync.exec')
    }
  }
}
