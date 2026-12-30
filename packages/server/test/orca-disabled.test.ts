import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { serverAdapter } from '../src/orca/adapter.js'
import { fakeOrca } from './fake-orca.js'
import { localPairingCode } from '../src/orca/local-pairing.js'
import { fakeDaemon, session } from './fake-daemon.js'
import { screen, startTestServer } from './helpers.js'

test('the environment disables pairing without changing an injected adapter', async () => {
  const { deps } = fakeOrca()
  const home = vi.fn()
  const orca = { ...deps, setOrcaClientHome: home }
  vi.stubEnv('PITTER_ORCA', 'off')
  onTestFinished(() => {
    vi.unstubAllEnvs()
  })
  const disabled = serverAdapter({ orca }, 'unused')
  await expect(disabled.localControlPairing()).rejects.toThrow('disabled')
  await expect(disabled.revokeLocalPairing('unused')).rejects.toThrow('disabled')
  expect(home).not.toHaveBeenCalled()
  expect(serverAdapter({ orca, orcaEnabled: true }, 'enabled').localControlPairing).toBe(orca.localControlPairing)
  expect(home).toHaveBeenCalledWith('enabled')
})

test('a missing CLI gives setup instructions without leaking the executable path', async () => {
  const error = await localPairingCode(join(tmpdir(), 'unavailable-secret-cli')).catch((e: Error) => e.message)
  expect(error).toContain('PITTER_ORCA_CLI')
  expect(error).not.toContain('unavailable-secret-cli')
})

test('disabled mode blocks pairing and requires fresh daemon authorization', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'pitter-disabled-'))
  const daemon = await fakeDaemon()
  onTestFinished(() => daemon.stop())
  daemon.state.sessions = [session('s1')]
  const first = await startTestServer({}, { dataDir })
  const api = (url: string, path: string, body: object, method = 'POST') =>
    fetch(url + '/api/v1/hosts' + path, { method, headers: first.auth, body: JSON.stringify(body) })
  const host = (await (await api(first.server.url, '', { name: 'test', pairingCode: 'sample' })).json()) as {
    id: string
  }
  expect((await api(first.server.url, '/' + host.id + '/daemon', { code: daemon.codeText() }, 'PUT')).ok).toBe(true)
  await first.server.close()
  const connect = vi.fn(() => {
    throw Error('unexpected Orca reconnect')
  })
  const pair = vi.fn(async () => 'unused')
  const { server } = await startTestServer(
    { hostConnection: connect, localPairingCode: pair },
    { dataDir, orcaEnabled: false },
  )
  onTestFinished(() => server.close())
  expect(connect).not.toHaveBeenCalled()
  expect(await (await api(server.url, '/local', {})).json()).toMatchObject({
    isLocal: true,
    state: 'connected',
  })
  expect(pair).not.toHaveBeenCalled()
  expect((await api(server.url, '', { name: 'test', pairingCode: 'sample' })).status).toBe(400)
  const desk = await screen(server.url)
  await vi.waitFor(() =>
    expect(
      desk
        .ofType('hosts.changed')
        .at(-1)
        ?.hosts.find((h) => h.id === host.id),
    ).toMatchObject({ state: 'disconnected' }),
  )
  expect(
    desk
      .ofType('hosts.changed')
      .at(-1)
      ?.hosts.find((h) => h.id === host.id)?.daemon,
  ).toBeUndefined()
  expect((await api(server.url, '/' + host.id + '/daemon', { code: daemon.codeText() }, 'PUT')).ok).toBe(true)
  await vi.waitFor(() =>
    expect(
      desk
        .ofType('hosts.changed')
        .at(-1)
        ?.hosts.find((h) => h.id === host.id),
    ).toMatchObject({
      state: 'disconnected',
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
