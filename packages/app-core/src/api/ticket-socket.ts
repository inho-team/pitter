/** Keeps synchronous screen controls while the HTTP exchange is pending. */
export class TicketSocket {
  binaryType: string = 'blob'
  onopen: (() => void) | null = null
  onmessage: ((event: { data?: unknown }) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  onclose: ((event: { code?: number }) => void) | null = null
  private socket?: WebSocket
  private closed = false

  constructor(origin: string, path: string, exchange: () => Promise<string>, revoked: (error: unknown) => boolean) {
    void exchange()
      .then((ticket) => {
        if (this.closed) return
        if (typeof ticket !== 'string' || !/^[A-Za-z0-9_-]+$/.test(ticket)) throw new Error('Invalid socket ticket')
        const url =
          origin.replace(/^http/, 'ws') + '/api/v1/' + path + (path.includes('?') ? '&' : '?') + 'ticket=' + ticket
        const ws = (this.socket = new WebSocket(url))
        if (this.binaryType === 'arraybuffer') ws.binaryType = 'arraybuffer'
        ws.onopen = () => this.onopen?.()
        ws.onmessage = (e) => this.onmessage?.(e)
        ws.onerror = (e) => this.onerror?.(e)
        ws.onclose = (e) => this.onclose?.(e)
      })
      .catch((e: unknown) => {
        if (!this.closed) this.onclose?.({ code: revoked(e) ? 4401 : 1006 })
      })
  }
  get readyState() {
    return this.socket?.readyState ?? 0
  }
  send(data: string) {
    this.socket?.send(data)
  }
  close() {
    this.closed = true
    const ws = this.socket
    if (!ws) return
    if (!this.onclose) ws.onopen = ws.onclose = ws.onerror = ws.onmessage = null
    ws.close()
  }
}
