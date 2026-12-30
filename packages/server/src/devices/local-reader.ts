import type { Readable } from 'node:stream'
import { DeviceError } from './device-errors.js'

/** Read exact protocol fields across arbitrary socket or pipe boundaries. */
export function reader(stream: Readable) {
  const chunks = stream[Symbol.asyncIterator]()
  let pending: Buffer = Buffer.alloc(0)
  return async (length: number): Promise<Buffer> => {
    if (length > 16 * 1024 * 1024) throw new DeviceError('stream_failed')
    const result = Buffer.allocUnsafe(length)
    let offset = 0
    while (offset < length) {
      if (!pending.length) {
        const chunk = await chunks.next()
        if (chunk.done) throw new DeviceError('stream_failed')
        pending = chunk.value
      }
      const n = pending.copy(result, offset, 0, length - offset)
      offset += n
      pending = pending.subarray(n)
    }
    return result
  }
}
