import { TicketSocket } from '@pitter/app-core/ticket-socket'
import { call, RequestFailed, type Credentials } from './api'

export function ticketSocket(c: Credentials, path: string) {
  return new TicketSocket(
    c.origin,
    path,
    async () => {
      const data = await call(fetch, c.origin, '/api/v1/ws-ticket', { method: 'POST', token: c.token })
      return (data as { ticket: string }).ticket
    },
    (e) => e instanceof RequestFailed && e.reason === 'revoked',
  )
}
