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
