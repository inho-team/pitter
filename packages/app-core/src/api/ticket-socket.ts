/** Keeps synchronous screen controls while the HTTP exchange is pending. */
export class TicketSocket {
  binaryType: string = 'blob'
  onopen: (() => void) | null = null
  onmessage: ((event: { data?: unknown }) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  onclose: ((event: { code?: number }) => void) | null = null
  private socket?: WebSocket
  private closed = false

  constructor(
    origin: string,
    path: string,
    exchange: () => Promise<string>,
    revoked: (error: unknown) => boolean,
    private readonly grant?: () => string | undefined,
  ) {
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
        if (this.closed) return
        this.closed = true
        this.onclose?.({ code: revoked(e) ? 4401 : 1006 })
      })
  }
  get readyState() {
    return this.socket?.readyState ?? (this.closed ? 3 : 0)
  }
  send(data: string) {
    if (this.closed) return
    if (!this.socket) {
      // React Native does not always expose DOMException.
      const error = new Error('The socket is still connecting.')
      error.name = 'InvalidStateError'
      throw error
    }
    const token = this.grant?.()
    this.socket.send(token ? JSON.stringify({ ...(JSON.parse(data) as object), unlockToken: token }) : data)
  }
  close() {
    this.closed = true
    const ws = this.socket
    if (!ws) return
    if (!this.onclose) ws.onopen = ws.onclose = ws.onerror = ws.onmessage = null
    ws.close()
  }
}
