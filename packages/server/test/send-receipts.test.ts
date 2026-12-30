import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SendOutcomeUnknown } from '@pitter/core-runtime/errors'
import { expect, test, vi } from 'vitest'
import { SendReceipts } from '../src/agents/send-receipts.js'
import { openStore } from '../src/storage/store.js'

const phone = 'phone'
const m = { hostId: 'pc', sessionId: 's', reqId: '00000000-0000-4000-8000-000000000001' }

test('restart preserves receipts by device, host and session without replaying an unknown write', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-receipts-'))
  let store = openStore(dir)
  try {
    const receipts = new SendReceipts(store)
    const send = vi.fn(async () => {})
    const uncertain = { ...m, reqId: '00000000-0000-4000-8000-000000000002' }
    await receipts.run(phone, m, send)
    await expect(
      receipts.run(phone, uncertain, async () => {
        throw new SendOutcomeUnknown('agent.send', undefined)
      }),
    ).rejects.toThrow(SendOutcomeUnknown)
    store.close()
    store = openStore(dir)
    const restarted = new SendReceipts(store)
    await restarted.run(phone, m, send)
    await expect(restarted.run(phone, uncertain, send)).rejects.toThrow(SendOutcomeUnknown)
    expect(send).toHaveBeenCalledOnce()
    await restarted.run('other', m, send)
    await restarted.run(phone, { ...m, hostId: 'other' }, send)
    await restarted.run(phone, { ...m, sessionId: 'other' }, send)
    await restarted.run(null, m, send)
    expect(send).toHaveBeenCalledTimes(5)
    for (let i = 0; i < 2; i++) await restarted.run(phone, { ...m, reqId: 'm1' }, send)
    expect(send).toHaveBeenCalledTimes(7)
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a definitive refusal allows retry while concurrent callers share one pending result', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-receipts-'))
  const store = openStore(dir)
  try {
    const receipts = new SendReceipts(store)
    const send = vi.fn(async () => {}).mockRejectedValueOnce(new Error('expired'))
    await expect(receipts.run(phone, m, send)).rejects.toThrow('expired')
    await Promise.all([receipts.run(phone, m, send), receipts.run(phone, m, send)])
    expect(send).toHaveBeenCalledTimes(2)
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

const retention = 30 * 24 * 60 * 60 * 1000
function key(device: string) {
  const scope = [device, m.hostId, m.sessionId, m.reqId]
  return 'agent.send.' + createHash('sha256').update(JSON.stringify(scope)).digest('hex')
}

test('restart gives undated receipts one full retry window, then removes only expired receipts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-receipts-'))
  const start = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start)
  let store = openStore(dir)
  try {
    store.setSetting(key(phone), 'done')
    store.setSetting(key('unknown'), 'pending')
    store.setSetting(key('retry'), 'refused')
    store.setSetting('agent.send.other', 'done')
    const send = vi.fn(async () => {})
    const receipts = new SendReceipts(store)
    await receipts.run(phone, m, send)
    await expect(receipts.run('unknown', m, send)).rejects.toThrow(SendOutcomeUnknown)
    clock.mockReturnValue(start + retention - 1)
    store.close()
    store = openStore(dir)
    const restarted = new SendReceipts(store)
    await restarted.run(phone, m, send)
    await expect(restarted.run('unknown', m, send)).rejects.toThrow(SendOutcomeUnknown)
    expect(send).not.toHaveBeenCalled()
    await restarted.run('recent', m, send)
    clock.mockReturnValue(start + retention)
    store.close()
    store = openStore(dir)
    const next = new SendReceipts(store)
    for (const device of [phone, 'unknown', 'retry']) expect(store.getSetting(key(device), null)).toBeNull()
    expect(store.getSetting('agent.send.other', null)).toBe('done')
    await next.run('recent', m, send)
    expect(send).toHaveBeenCalledOnce()
    await next.run('unknown', m, send)
    expect(send).toHaveBeenCalledTimes(2)
  } finally {
    clock.mockRestore()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a live sweep keeps in-flight work and measures the retry window from completion', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-receipts-'))
  const store = openStore(dir)
  const start = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start)
  try {
    const receipts = new SendReceipts(store)
    const send = vi.fn(async () => {})
    await receipts.run('old', m, send)
    const gate = Promise.withResolvers<void>()
    const first = receipts.run(phone, m, () => gate.promise)
    clock.mockReturnValue(start + retention)
    await receipts.run('other', m, send)
    expect(store.getSetting(key('old'), null)).toBeNull()
    expect(store.getSetting(key(phone), null)).toMatchObject({ status: 'pending' })
    const retry = receipts.run(phone, m, send)
    gate.resolve()
    await Promise.all([first, retry])
    clock.mockReturnValue(start + 2 * retention - 1)
    await receipts.run(phone, m, send)
    expect(send).toHaveBeenCalledTimes(2)
    clock.mockReturnValue(start + 2 * retention)
    await receipts.run(phone, m, send)
    expect(send).toHaveBeenCalledTimes(3)
  } finally {
    clock.mockRestore()
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
