import type { Connection, ConnectionResult, ConnectionsSnapshot } from '@pitter/protocol'
import { expect } from 'vitest'
import type { FakeSshd } from '../../connections/test/fake-sshd.js'

export const PASSWORD = 'pw-secret'

type Is<S extends ConnectionResult['state']> = Extract<ConnectionResult, { state: S }>
export function as<S extends ConnectionResult['state']>(r: ConnectionResult, state: S): Is<S> {
  expect(r).toMatchObject({ state })
  return r as Is<S>
}
type Call = (path: string, method?: string, body?: unknown) => Promise<{ status: number; body: unknown }>

export function api(call: Call) {
  const post = async (path: string, body: unknown) => (await call(path, 'POST', body)).body as ConnectionResult
  return {
    call,
    list: async () => (await call('/connections')).body as ConnectionsSnapshot,
    create: async (s: FakeSshd, over: Record<string, unknown> = {}) => {
      const r = await call('/connections', 'POST', {
        name: 'Test',
        kind: 'ssh',
        host: '127.0.0.1',
        port: s.port,
        user: 'me',
        auth: 'password',
        secrets: { password: PASSWORD },
        ...over,
      })
      expect(r.status).toBe(200)
      return r.body as Connection
    },
    open: (id: string, size = { cols: 100, rows: 30 }) => post(`/connections/${id}/open`, size),
    answer: (attempt: string, answers: string[] | null) => post('/connections/answer', { attempt, answers }),
    trust: (id: string, seen: unknown) => call(`/connections/${id}/host-key`, 'POST', { accept: true, seen }),
  }
}
