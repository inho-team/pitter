import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { MailDb } from '../src/mail/mail-db.js'
import { AccountSync } from '../src/mail/sync.js'

test('waking repeatedly keeps the offline retry deadline and exponential backoff', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mail-retry-'))
  const db = new MailDb(join(dir, 'cache'))
  const open = vi.fn(async () => {
    throw new Error('offline')
  })
  const sync = new AccountSync({
    accountId: 'example',
    open,
    db,
    changed: vi.fn(),
    log: vi.fn(),
    now: Date.now,
    times: { retryMs: 100, retryMaxMs: 200 },
  })
  vi.useFakeTimers()
  try {
    sync.restart()
    await vi.advanceTimersByTimeAsync(0)
    for (const delay of [100, 200, 200]) {
      expect(sync.status.state).toBe('offline')
      const attempts = open.mock.calls.length
      await vi.advanceTimersByTimeAsync(delay - 1)
      sync.wake()
      sync.wake()
      expect(open).toHaveBeenCalledTimes(attempts)
      await vi.advanceTimersByTimeAsync(1)
      expect(open).toHaveBeenCalledTimes(attempts + 1)
    }
    sync.stop()
    await vi.advanceTimersByTimeAsync(500)
    expect(open).toHaveBeenCalledTimes(4)
  } finally {
    sync.stop()
    vi.useRealTimers()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
