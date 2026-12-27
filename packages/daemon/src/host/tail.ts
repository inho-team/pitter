// Four MiB per PTY preserves the old disconnected queue capacity. Never parse or re-encode PTY bytes.
export const TAIL_BYTES = 4 << 20

export class RawTail {
  private bytes = Buffer.alloc(0)
  private cursor = 0
  private total = 0

  push(data: Buffer): void {
    if (!data.length) return
    const needed = Math.min(TAIL_BYTES, this.total + data.length)
    if (needed > this.bytes.length) {
      const next = Buffer.allocUnsafe(Math.min(TAIL_BYTES, Math.max(4096, needed, this.bytes.length * 2)))
      this.bytes.copy(next)
      this.bytes = next
      this.cursor = this.total
    }
    this.total += data.length
    if (data.length >= TAIL_BYTES) {
      data.copy(this.bytes, 0, data.length - TAIL_BYTES)
      this.cursor = 0
      return
    }
    const first = data.copy(this.bytes, this.cursor)
    if (first < data.length) data.copy(this.bytes, 0, first)
    this.cursor = (this.cursor + data.length) % this.bytes.length
  }

  replay(from = 0) {
    const truncated = this.total > TAIL_BYTES
    const bytes =
      this.total < this.bytes.length
        ? this.bytes.subarray(0, this.total)
        : Buffer.concat([this.bytes.subarray(this.cursor), this.bytes.subarray(0, this.cursor)])
    const first = this.total - bytes.length
    const skip = Number.isSafeInteger(from) && from <= this.total ? Math.max(0, from - first) : 0
    return { dataBase64: bytes.toString('base64', skip), truncated, total: this.total }
  }
}
