import { createHash } from 'node:crypto'
import { SendOutcomeUnknown } from '@pitter/core-runtime/errors'
import type { Store } from '../storage/store.js'

type Receipt = { status: 'pending' | 'done' | 'refused'; updatedAt: number }
// After 30 days even an interrupted write can be retried. A live send never expires.
const hour = 60 * 60 * 1000
const retention = 30 * 24 * hour
type Request = { hostId: string; sessionId: string; reqId?: string }

// Older clients restart their counters on each launch. Only globally unique
// request ids can safely identify a send across sockets and process restarts.
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i

export class SendReceipts {
  private readonly active = new Map<string, Promise<void>>()
  private lastSweep = Date.now()
  constructor(private readonly store: Pick<Store, 'getSetting' | 'setSetting' | 'pruneSendReceipts'>) {
    store.pruneSendReceipts(this.lastSweep - retention, [], this.lastSweep)
  }

  private record(key: string, status: Receipt['status']) {
    this.store.setSetting(key, { status, updatedAt: Date.now() })
  }

  async run(deviceId: string | null, request: Request, send: () => Promise<void>): Promise<void> {
    const { hostId, sessionId, reqId } = request
    if (!reqId || !uuid.test(reqId)) return send()
    const scope = [deviceId, hostId, sessionId, reqId]
    const key = 'agent.send.' + createHash('sha256').update(JSON.stringify(scope)).digest('hex')
    const pending = this.active.get(key)
    if (pending) return pending
    const now = Date.now()
    if (now - this.lastSweep >= hour) {
      this.store.pruneSendReceipts(now - retention, [...this.active.keys()])
      this.lastSweep = now
    }
    const receipt = this.store.getSetting<Receipt | null>(key, null)
    if (receipt && receipt.updatedAt > now - retention) {
      if (receipt.status === 'done') return
      if (receipt.status === 'pending') throw new SendOutcomeUnknown('agent.send', undefined)
    }

    // Persist before consuming single-use attachments. A crash in either
    // system blocks replay for the full retention window.
    this.record(key, 'pending')
    const work = Promise.resolve().then(send)
    this.active.set(key, work)
    try {
      await work
    } catch (e) {
      if (!(e instanceof SendOutcomeUnknown)) this.record(key, 'refused')
      throw e
    } finally {
      this.active.delete(key)
    }
    try {
      this.record(key, 'done')
    } catch (e) {
      throw new SendOutcomeUnknown('agent.send', e)
    }
  }
}
