import type { ApprovalPreview } from '@pitter/protocol'
import { expect, test, vi } from 'vitest'
import { pair, start } from './external-fixture.js'
import { screen } from './helpers.js'
import { phoneFetch } from './socket-ticket.js'

test('only the computer can request a practice approval and the paired phone decides once without running work', async () => {
  const run = vi.fn(async () => {})
  const localProviders = [{ id: 'codex', available: async () => true, run }]
  const t = await start('ok', undefined, { localProviders })
  const ext = 'http://127.0.0.1:' + (await t.enable()).port
  const { cookie } = await pair(t, ext)
  const phone = (path: string, body?: object) =>
    phoneFetch(ext + path, {
      headers: { cookie, 'content-type': 'application/json' },
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    })
  const path = '/api/v1/approvals/practice'
  const ask = () => t.local(path, { method: 'POST', body: '{}' })
  expect((await phone(path, {})).ok).toBe(false)
  const client = await screen(t.server.url)
  try {
    expect((await ask()).status).toBe(202)
    expect((await ask()).status).toBe(409)
    const last = () => client.ofType('approvals.changed').at(-1)?.requests[0]
    await vi.waitFor(() => expect(last()?.state).toBe('pending'))
    const endpoint = '/api/v1/approvals/' + last()!.id
    const { token, digest, risk } = (await (await phone(endpoint)).json()) as ApprovalPreview
    expect(risk).toBe('read')
    const decide = () => phone(endpoint + '/decision', { token, digest, decision: 'approve' })
    const other = await pair(t, ext)
    expect(other.r.ok).toBe(true)
    const replay = await phoneFetch(ext + endpoint + '/decision', {
      method: 'POST',
      headers: { cookie: other.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ token, digest, decision: 'approve' }),
    })
    expect(replay.status).toBe(409)
    expect((await decide()).ok).toBe(true)
    expect((await decide()).status).toBe(409)
    await vi.waitFor(() => expect(last()?.state).toBe('approved'))
    expect(run).not.toHaveBeenCalled()
  } finally {
    client.ws.close()
  }
})
