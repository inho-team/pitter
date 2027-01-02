import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as sleep } from 'node:timers/promises'

const BUSY = 5

/** Whether a test file starts Electron itself or through a shared helper. */
export const opensWindow = (source: string) =>
  /\b_electron\b|\bimport electron\b|(?:require|\))\('electron'\)|\/browser-tools-app\b/.test(source)

/**
 * Waits until no other test run on this computer has windows open, then returns the release function.
 * Windows share the keyboard focus, so two checkouts must not open them together.
 * The system drops a SQLite lock when its process ends, so a killed run never blocks the next one.
 */
export async function takeScreen(file = join(tmpdir(), 'pitter-test-screen.db'), limit = 15 * 60_000) {
  const db = new DatabaseSync(file)
  const end = Date.now() + limit
  let told = false
  for (;;) {
    try {
      db.exec('BEGIN EXCLUSIVE')
      return () => db.close()
    } catch (e) {
      if ((e as { errcode?: number }).errcode !== BUSY || Date.now() >= end) {
        db.close()
        throw new Error('Could not reserve the screen for window tests', { cause: e })
      }
    }
    if (!told) process.stderr.write('Waiting for the window tests of another checkout.\n')
    told = true
    await sleep(200)
  }
}
