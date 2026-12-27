import { createHash } from 'node:crypto'
import { SendOutcomeUnknown } from '@pitter/core-runtime/errors'
import type { Store } from '../storage/store.js'

type Receipt = 'pending' | 'done' | 'refused'
type Request = { hostId: string; sessionId: string; reqId?: string }

// Older clients restart their counters on each launch. Only globally unique
// request ids can safely identify a send across sockets and process restarts.
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i

export class SendReceipts {
  private readonly active = new Map<string, Promise<void>>()
  constructor(private readonly store: Pick<Store, 'getSetting' | 'setSetting'>) {}

  async run(deviceId: string | null, request: Request, send: () => Promise<void>): Promise<void> {
    const { hostId, sessionId, reqId } = request
    if (!reqId || !uuid.test(reqId)) return send()
    const scope = [deviceId, hostId, sessionId, reqId]
    const key = 'agent.send.' + createHash('sha256').update(JSON.stringify(scope)).digest('hex')
    const pending = this.active.get(key)
    if (pending) return pending
    const receipt = this.store.getSetting<Receipt | null>(key, null)
    if (receipt === 'done') return
    if (receipt === 'pending') throw new SendOutcomeUnknown('agent.send', undefined)

    // Persist before consuming single-use attachments. A crash in either
    // system leaves a pending receipt, never permission to replay a write.
    this.store.setSetting(key, 'pending')
    const work = Promise.resolve().then(send)
    this.active.set(key, work)
    try {
      await work
    } catch (e) {
      if (!(e instanceof SendOutcomeUnknown)) this.store.setSetting(key, 'refused')
      throw e
    } finally {
      this.active.delete(key)
    }
    try {
      this.store.setSetting(key, 'done')
    } catch (e) {
      throw new SendOutcomeUnknown('agent.send', e)
    }
  }
}
