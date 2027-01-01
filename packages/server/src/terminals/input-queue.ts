/**
 * Sends input in order for each terminal. Input that arrives while sending is gathered and sent together next.
 * Input after one that ends with Enter (\r) is not merged, though. If a shell gets "command1\rcommand2\r" at once, it does not run the second command.
 */
export class InputQueue {
  private pending: { data: string; token: string | undefined }[] = []
  private running = false

  constructor(
    private readonly send: (data: string, token?: string) => Promise<void>,
    private readonly onError: (e: unknown) => void,
  ) {}

  push(data: string, token?: string): void {
    const last = this.pending.at(-1)
    if (last && last.token === token && !last.data.endsWith('\r')) last.data += data
    else this.pending.push({ data, token })
    if (!this.running) void this.drain()
  }

  private async drain(): Promise<void> {
    this.running = true
    try {
      for (let entry = this.pending.shift(); entry !== undefined; entry = this.pending.shift()) {
        try {
          await this.send(entry.data, entry.token)
        } catch (e) {
          this.onError(e)
        }
      }
    } finally {
      this.running = false
    }
  }
}
