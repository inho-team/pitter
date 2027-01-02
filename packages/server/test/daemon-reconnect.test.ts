import { tokenBox } from './token-box.js'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { fakeDaemon, session } from './fake-daemon.js'
import { screen, startTestServer } from './helpers.js'

test('reconnects only the saved daemon and rejects legacy pairing', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'pitter-disabled-'))
  const daemon = await fakeDaemon()
  onTestFinished(() => daemon.stop())
  daemon.state.sessions = [session('s1')]
  const first = await startTestServer({ dataDir, secrets: tokenBox })
  const api = (url: string, path: string, body: object, method = 'POST') =>
    fetch(url + '/api/v1/hosts' + path, { method, headers: first.auth, body: JSON.stringify(body) })
  const host = await (await api(first.server.url, '/daemon', { name: 'test', code: daemon.codeText() })).json()
  await first.server.close()
  const { server } = await startTestServer({ dataDir, secrets: tokenBox })
  onTestFinished(() => server.close())
  expect((await api(server.url, '', { name: 'test', pairingCode: 'sample' })).status).toBe(404)
  const desk = await screen(server.url)
  await vi.waitFor(() =>
    expect(
      desk
        .ofType('hosts.changed')
        .at(-1)
        ?.hosts.find((h) => h.id === host.id),
    ).toMatchObject({
      state: 'connected',
      daemon: { state: 'connected' },
    }),
  )
  const hostId = host.id
  desk.send({ type: 'terminal.open', reqId: 'bad', hostId, worktreeId: 'krill:unknown' })
  await vi.waitFor(() => expect(desk.ofType('error')).toHaveLength(1))
  expect(daemon.got.some((m) => m.type === 'create')).toBe(false)
  desk.send({
    type: 'terminal.open',
    reqId: 'r',
    hostId,
    worktreeId: 'krill:' + daemon.state.sessions[0]!.cwd,
    cwd: 'not-advertised',
  })
  await vi.waitFor(() => expect(desk.ofType('terminal.opened')[0]?.terminalId).toBe('krill:s2'))
  expect(daemon.state.sessions[1]?.cwd).toBe(daemon.state.sessions[0]!.cwd)
  const ref = { hostId, terminalId: 'krill:s2' }
  desk.send({ type: 'terminal.attach', reqId: 'a', ...ref, cols: 80, rows: 24 })
  await vi.waitFor(() => expect(desk.ofType('terminal.snapshot')).toHaveLength(1))
  desk.send({ type: 'terminal.input', ...ref, data: 'hello' })
  await vi.waitFor(() => expect(daemon.got).toContainEqual({ type: 'input', id: 's2', data: 'hello' }))
  daemon.send({ type: 'data', id: 's2', data: 'result' })
  await vi.waitFor(() => expect(desk.ofType('terminal.data').at(-1)?.data).toBe('result'))
  desk.send({ type: 'terminal.close', reqId: 'c', ...ref })
  await vi.waitFor(() => expect(desk.ofType('terminal.closed')).toHaveLength(1))
})
