import { expect, onTestFinished, test, vi } from 'vitest'
import { fakeDaemon, session } from './fake-daemon.js'
import { screen, startTestServer } from './helpers.js'
import type { TreeRepo } from '@pitter/protocol'
import { pair, start } from './external-fixture.js'
import { phoneFetch } from './socket-ticket.js'

test('a daemon terminal updates the desktop and a paired phone through the authenticated terminal list', async () => {
  const daemon = await fakeDaemon()
  onTestFinished(daemon.stop)
  const t = await start('ok')
  const { port } = await t.enable()
  const external = `http://127.0.0.1:${port}`
  const { cookie } = await pair(t, external)
  const desktop = await screen(t.server.url)
  const phone = await screen(external, cookie)
  onTestFinished(() => {
    desktop.ws.close()
    phone.ws.close()
  })
  const base = session('s1', { cwd: 'C:\\project' })
  const lastCwd = 'C:\\project\\src'
  const raw = { pid: 2, name: 'node', argv: ['C:\\bin\\node', '--token=value'], cwd: lastCwd }
  const foreground = { ...raw, argv: ['node', '…'] }
  daemon.state.sessions = [{ ...base, foreground: raw, lastCwd }]
  const linked = await t.local('/api/v1/hosts/daemon', {
    method: 'POST',
    body: JSON.stringify({ code: daemon.codeText(), name: 'Windows' }),
  })
  expect(linked.ok).toBe(true)
  const { id: hostId } = (await linked.json()) as { id: string }
  const ref = { hostId, terminalId: 'krill:s1' }
  for (const client of [desktop, phone]) {
    await vi.waitFor(() =>
      expect(client.ofType('terminal.foreground')).toMatchObject([{ ...ref, foreground, lastCwd }]),
    )
  }

  const path = `/api/v1/hosts/${hostId}/tree`
  expect((await fetch(external + path)).status).toBe(401)
  const list = await phoneFetch(external + path, { headers: { cookie } })
  expect(list.ok).toBe(true)
  const [repo] = (await list.json()) as TreeRepo[]
  expect(repo?.worktrees[0]?.terminals).toMatchObject([{ id: ref.terminalId, foreground, lastCwd }])
  const treeChanges = desktop.ofType('tree.changed').filter((m) => m.hostId === hostId).length

  daemon.send({ type: 'sessions', sessions: [{ ...base, foreground: raw, lastCwd }] })
  daemon.send({ type: 'sessions', sessions: [{ ...base, foreground: null, lastCwd }] })
  for (const client of [desktop, phone]) {
    await vi.waitFor(() =>
      expect(client.ofType('terminal.foreground')).toMatchObject([
        { ...ref, foreground, lastCwd },
        { ...ref, foreground: null, lastCwd },
      ]),
    )
  }
  expect(desktop.ofType('tree.changed').filter((m) => m.hostId === hostId)).toHaveLength(treeChanges)
})

test('a desktop and a phone share the same Pitter terminal, and the size returns when the phone leaves', async () => {
  const daemon = await fakeDaemon()
  daemon.state.sessions = [session('seed', { cwd: 'C:\\p' })]
  const { server, auth } = await startTestServer()
  onTestFinished(async () => {
    await server.close()
    await daemon.stop()
  })
  const api = async (path: string, method: string, body: object) =>
    (await fetch(`${server.url}/api/v1${path}`, { method, headers: auth, body: JSON.stringify(body) })).json()
  const [desk, phone] = [await screen(server.url), await screen(server.url)]
  const { id: hostId } = (await api('/hosts/daemon', 'POST', { name: 'win', code: daemon.codeText() })) as {
    id: string
  }
  const hosts = () =>
    desk
      .ofType('hosts.changed')
      .at(-1)
      ?.hosts.find((h) => h.id === hostId)
  await vi.waitFor(() => expect(hosts()).toMatchObject({ daemon: { state: 'connected' } }))

  desk.send({ type: 'terminal.open', reqId: 'r1', hostId, worktreeId: 'krill:C:\\p' })
  const { terminalId } = await vi.waitFor(() => {
    const [m] = desk.ofType('terminal.opened')
    if (!m) throw new Error('not yet')
    return m
  })
  expect(terminalId).toBe('krill:s2')
  const ref = { hostId, terminalId }
  desk.send({ type: 'terminal.attach', reqId: 'r2', ...ref, cols: 110, rows: 30 })
  await vi.waitFor(() => expect(desk.ofType('terminal.snapshot')).toHaveLength(1))
  // The size is fitted first and then the snapshot arrives.
  expect(desk.ofType('terminal.snapshot')[0]).toMatchObject({ cols: 110, rows: 30, answered: true })
  expect(desk.ofType('terminal.snapshot')[0]).not.toHaveProperty('gap')
  phone.send({ type: 'terminal.attach', reqId: 'r3', ...ref, cols: 40, rows: 20, phone: true })
  await vi.waitFor(() => expect(phone.ofType('terminal.size').at(-1)).toMatchObject({ cols: 40, rows: 20 }))
  expect(desk.ofType('terminal.fit').at(-1)).toMatchObject({ mode: 'phone', cols: 40 })

  phone.send({ type: 'terminal.input', ...ref, data: 'é' })
  await vi.waitFor(() => expect(daemon.got).toContainEqual({ type: 'input', id: 's2', data: 'é' }))
  daemon.send({ type: 'data', id: 's2', data: 'output' })
  for (const s of [desk, phone]) await vi.waitFor(() => expect(s.ofType('terminal.data').at(-1)?.data).toBe('output'))

  phone.ws.close()
  desk.send({ type: 'terminal.restore', ...ref })
  await vi.waitFor(() => expect(daemon.state.sessions[1]).toMatchObject({ cols: 110, rows: 30 }))
  // Both at the phone size and after returning, the desktop gets a size control.
  await vi.waitFor(() => expect(desk.ofType('terminal.size').map((m) => m.cols)).toEqual([40, 110]))
  desk.send({ type: 'terminal.close', reqId: 'r4', ...ref })
  await vi.waitFor(() => expect(desk.ofType('terminal.closed')).toMatchObject([{ reqId: 'r4' }]))
  expect(daemon.state.sessions.map((s) => s.id)).toEqual(['seed'])
  expect(desk.ofType('error')).toEqual([])
})

test('an agent in a daemon terminal reaches the screen and the alerts, and does not alert again after a disconnect and return', async () => {
  const daemon = await fakeDaemon()
  const { server, auth } = await startTestServer()
  onTestFinished(async () => {
    await server.close()
    await daemon.stop()
  })
  const api = async (path: string, method: string, body: object) =>
    (await fetch(`${server.url}/api/v1${path}`, { method, headers: auth, body: JSON.stringify(body) })).json()
  const desk = await screen(server.url)
  const show = (state: 'working' | 'blocked') => {
    daemon.state.sessions = [session('s1', { agent: { state, app: 'codex', at: 1 } })]
    daemon.send({ type: 'sessions', sessions: daemon.state.sessions })
  }
  const agents = () =>
    desk
      .ofType('agents.changed')
      .at(-1)
      ?.sessions.filter((s) => s.hostId === hostId)
      .map((s) => [s.terminalId, s.status])
  const { id: hostId } = (await api('/hosts/daemon', 'POST', { name: 'win', code: daemon.codeText() })) as {
    id: string
  }
  await vi.waitFor(() => expect(daemon.sockets.size).toBe(1))
  show('working')
  await vi.waitFor(() => expect(agents()).toEqual([['krill:s1', 'working']]))
  show('blocked')
  await vi.waitFor(() => expect(desk.ofType('alert').map((m) => m.alert.kind)).toEqual(['needsYou']))

  daemon.drop()
  await vi.waitFor(() => expect(agents()).toEqual([]))
  await vi.waitFor(() => expect(agents()).toEqual([['krill:s1', 'attention']]), 5000)
  expect(desk.ofType('alert')).toHaveLength(1)
})
