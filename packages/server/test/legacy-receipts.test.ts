import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { openStore } from '../src/storage/store.js'

test('startup retires only legacy receipts outside the 30-day recovery window', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-receipts-'))
  const now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  const key = 'agent.send.' + 'a'.repeat(64)
  const retention = 30 * 24 * 60 * 60 * 1000
  let store = openStore(dir)
  try {
    store.setSetting(key, 'pending')
    store.setSetting('agent.send.other', 'done')
    for (const elapsed of [0, retention - 1, retention]) {
      store.close()
      clock.mockReturnValue(now + elapsed)
      store = openStore(dir)
      expect(store.getSetting(key, null)).toEqual(elapsed < retention ? { status: 'pending', updatedAt: now } : null)
      expect(store.getSetting('agent.send.other', null)).toBe('done')
    }
  } finally {
    clock.mockRestore()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
