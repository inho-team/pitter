import { vi } from 'vitest'

export const sockets = []
export class Socket {
  readyState = 1
  close = vi.fn()
  send = vi.fn()
  constructor(url, protocols, options) {
    this.url = url
    this.headers = options?.headers
    sockets.push(this)
  }
  message(value) {
    this.onmessage({ data: JSON.stringify(value) })
  }
}
