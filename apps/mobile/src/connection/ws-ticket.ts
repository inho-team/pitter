import { unlock } from '../state/admin'
import { TicketSocket } from '@pitter/app-core/ticket-socket'
import { call, RequestFailed, type Credentials } from './api'

export function ticketSocket(c: Credentials, path: string) {
  return new TicketSocket(
    c.origin,
    path,
    async () => {
      const data = await call(fetch, c, '/api/v1/ws-ticket', { method: 'POST' })
      return (data as { ticket: string }).ticket
    },
    (e) => e instanceof RequestFailed && e.reason === 'revoked',
    path === 'ws' ? undefined : () => unlock.token(),
  )
}
