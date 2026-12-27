/** Both clients cancel on any valid server message, hide, disconnect or disposal. */
export class WakeProbe {
  private timer?: ReturnType<typeof setTimeout> | undefined

  get pending() {
    return this.timer !== undefined
  }

  cancel() {
    clearTimeout(this.timer)
    this.timer = undefined
  }

  start(socket: { send(data: string): void }, failed: () => void) {
    this.cancel()
    this.timer = setTimeout(failed, 3000)
    try {
      socket.send(JSON.stringify({ v: 1, type: 'connection.probe' }))
    } catch {
      this.cancel()
      failed()
    }
  }
}
