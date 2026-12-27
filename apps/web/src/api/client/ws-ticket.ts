import { TicketSocket } from '@pitter/app-core/ticket-socket'
import { REQUEST_MS } from '../request-timeout.js'
import { deviceFetch } from './proof.js'

export function ticketSocket(base: string, token: string, path: string) {
  return new TicketSocket(
    base,
    path,
    async () => {
      const r = await deviceFetch(base + '/api/v1/ws-ticket', {
        method: 'POST',
        credentials: 'same-origin',
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_MS),
        headers: token ? { authorization: 'Bearer ' + token } : {},
      })
      if (!r.ok) throw r.status
      return ((await r.json()) as { ticket: string }).ticket
    },
    (e) => !token && e === 401,
  )
}
