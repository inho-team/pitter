import { phoneFetch, ticketUrl } from './socket-ticket.js'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  UNLOCK_HEADER,
  type CliComputerActed,
  type CliComputerUsed,
  type ComputerSnapshot,
  type HostComputer,
  type RemoteStatus,
  type Unlocked,
} from '@pitter/protocol'
import { afterEach, expect, test, vi } from 'vitest'
import WebSocket from 'ws'
import { createCliRoutes } from '../src/cli/cli-access.js'
import type { CliCaller } from '../src/callers/cli-caller.js'
import { startPitterServer } from '../src/index.js'
import { control } from './computer-fixture.js'
import { LocalSessions } from '../src/agents/local-session.js'
import { HostsService } from '../src/hosts/hosts-service.js'
import * as native from '../src/computer/local-computer.js'
import { screen, TOKEN } from './helpers.js'
import { from } from './cli-fixture.js'

const WAIT = { reason: 'tidy the table', timeoutMs: 20 }
const PATHS = [
  ['/computer/apps', {}],
  ['/computer/use', { app: 'Numbers', ...WAIT, access: 'computer:exec' }],
  ['/computer/open', { app: 'Numbers' }],
  ['/computer/windows', { app: 'Numbers' }],
  ['/computer/read', { app: 'Numbers', shot: false }],
  ['/computer/wait', { app: 'Numbers', until: { kind: 'text', value: 'Save' }, timeoutMs: 20 }],
  ['/computer/act', { app: 'Numbers', action: { kind: 'click', element: 1 } }],
] as const

async function routes(approved = true) {
  const t = await control({ approveAction: approved })
  const callers: Record<string, CliCaller> = { local: t.me, kept: from(t.mini), free: from(t.mini, true) }
  const app = createCliRoutes({ lookup: t.lookup, computer: t.c } as never, (k) => callers[k ?? ''])
  const call = async <T = { message: string }>(by: string, path: string, body: object) => {
    const r = await app.request(path, {
      method: 'POST',
      headers: { authorization: `Bearer ${by}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    return { status: r.status, body: (await r.json()) as T }
  }
  return { ...t, call }
}

test('an app grant cannot replace approval of an individual action', async () => {
  const t = await routes(false)
  const target = { me: 's1', app: 'Numbers' }
  await t.call('local', '/computer/use', { ...target, ...WAIT, access: 'computer:exec' })
  t.c.answer((await t.card()).id, true)
  await t.call('local', '/computer/read', { ...target, shot: false })
  expect(
    (await t.call('local', '/computer/act', { app: 'Numbers', me: 's1', action: { kind: 'click', element: 1 } }))
      .status,
  ).toBe(403)
  expect(t.world.sent).toEqual([])
})
test('asks, reads and controls through the command routes', async () => {
  const t = await routes()
  const me = { me: 's1' }
  expect(
    (
      await t.call<CliComputerUsed>('local', '/computer/use', {
        ...me,
        app: 'Numbers',
        ...WAIT,
        access: 'computer:exec',
      })
    ).body.state,
  ).toBe('waiting')
  t.c.answer((await t.card()).id, true)
  for (const [path, body] of PATHS) expect((await t.call('local', path, { ...me, ...body })).status, path).toBe(200)
  const acted = await t.call<CliComputerActed>('local', '/computer/act', {
    ...me,
    app: 'Numbers',
    action: { kind: 'set', element: 2, text: 'new value' },
  })
  expect(acted.body).toMatchObject({ state: 'sent', verified: true })
  expect(t.world.sent.at(-1)!.action).toEqual({ kind: 'set', element: 2, text: 'new value' })
})

test('a blocked device can neither see nor touch apps on another device, and an allowed one can', async () => {
  const t = await routes()
  for (const [path, body] of PATHS) {
    const r = await t.call('kept', path, { me: 's3', host: 'mac', ...body })
    expect(r.status, path).toBe(403)
    expect(r.body.message).toContain('only on the device itself')
  }
  expect(t.c.snapshot().asks).toEqual([])
  for (const by of ['kept', 'free']) expect((await t.call(by, '/computer/apps', { me: 's3' })).status, by).toBe(403)
  expect((await t.call('free', '/computer/apps', { me: 's3', host: 'mac' })).status).toBe(200)
})

test('400 for an unknown value, 403 without permission', async () => {
  const t = await routes()
  const bad = { me: 's1', app: 'Numbers', action: { kind: 'click', element: 1 }, sneaky: true }
  expect((await t.call('local', '/computer/act', bad)).status).toBe(400)
  expect((await t.call('local', '/computer/apps', {})).status).toBe(400)
  const r = await t.call('local', '/computer/read', { me: 's1', app: 'Numbers', shot: false })
  expect(r).toMatchObject({ status: 403, body: { code: 'forbidden' } })
  expect(r.body.message).toContain('pitter computer use')
})

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
  vi.restoreAllMocks()
})

/** This computer, where chat s1 is open, and a registered phone. */
async function server() {
  const dataDir = mkdtempSync(join(tmpdir(), 'krill-computer-'))
  const helper = native.localComputer(async (request) => {
    if ('op' in request && request.op === 'info') return { platform: 'darwin', missing: [], locked: false }
    if ('op' in request && request.op === 'apps') return [{ id: 'com.apple.Numbers', name: 'Numbers', pid: 7 }]
    throw new Error('unexpected helper request')
  })
  vi.spyOn(native, 'localComputer').mockReturnValue(helper)
  vi.spyOn(HostsService.prototype, 'agentRoot').mockImplementation(async (_host, me) => me)
  let chats = ['s1']
  vi.spyOn(LocalSessions.prototype, 'list').mockImplementation((hostId) =>
    chats.map((sessionId) => ({
      hostId,
      sessionId,
      worktreeId: 'w',
      agent: 'claude',
      status: 'working' as const,
      title: 'Table chat',
      updatedAt: 1,
    })),
  )
  const subscriptions = vi.spyOn(LocalSessions.prototype, 'subscribe')
  const s = await startPitterServer({
    dataDir,
    sessionToken: TOKEN,
    port: 0,
    externalPort: 0,
    tailscale: async (a) => (a[0] === 'status' ? JSON.stringify({ Self: { DNSName: 'mac.tail1.ts.net.' } }) : ''),
    localProviders: [],
    log: () => {},
  })
  close = s.close
  const ask = async <T>(base: string, method: string, path: string, body: unknown, headers: Record<string, string>) => {
    const r = await phoneFetch(`${base}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: r.status, body: (await r.json().catch(() => ({}))) as T }
  }
  const ui = <T = unknown>(method: string, path: string, body?: unknown, token = TOKEN) =>
    ask<T>(s.url, method, path, body, { authorization: `Bearer ${token}` })
  const cliToken = (JSON.parse(readFileSync(join(dataDir, 'cli.json'), 'utf8')) as { token: string }).token
  const { body: hosts } = await ui<{ id: string; isLocal: boolean }[]>('GET', '/api/v1/hosts')
  const hostId = hosts.find((h) => h.isLocal)!.id
  const agents = (ids: string[]) => {
    chats = ids
    for (const [on] of subscriptions.mock.calls)
      on({ v: 1, type: 'agent.items', hostId, sessionId: ids[0]!, items: [], removed: [] })
  }
  const { body: remote } = await ui<RemoteStatus>('PATCH', '/api/v1/remote', { enabled: true })
  const { body: code } = await ui<{ code: string }>('POST', '/api/v1/remote/code')
  const ext = `http://127.0.0.1:${remote.port}`
  const r = await phoneFetch(`${ext}/api/v1/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: code.code, name: 'iPhone' }),
  })
  const cookie = r.headers.get('set-cookie')!.split(';')[0]!
  const phone = <T = unknown>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    ask<T>(ext, method, path, body, { cookie, ...headers })
  const cli = <T = { message: string }>(path: string, body: object) => ui<T>('POST', `/cli/v1${path}`, body, cliToken)
  const want = (timeoutMs = 20) =>
    cli<CliComputerUsed>('/computer/use', { me: 's1', app: 'Numbers', reason: 'tidy the table', timeoutMs })
  return { s, ui, phone, cli, want, cliToken, hostId, ext, cookie, agents }
}

const latest = (w: { ofType(t: 'computer.changed'): ComputerSnapshot[] }) => w.ofType('computer.changed').at(-1)

test('turned on in settings, the card goes to the screen and the phone and is answered on the phone; the command token cannot answer', async () => {
  const t = await server()
  const path = `/api/v1/hosts/${t.hostId}/computer`
  expect((await t.ui<HostComputer>('GET', path)).body).toEqual({ on: false })
  expect((await t.want()).status).toBe(403)
  expect(await t.ui<HostComputer>('POST', path, {})).toEqual({ status: 200, body: { on: true } })

  const w = await screen(t.s.url)
  const seen: ComputerSnapshot[] = []
  const p = new WebSocket(await ticketUrl(`${t.ext.replace('http', 'ws')}/api/v1/ws`, { cookie: t.cookie }), {
    headers: { cookie: t.cookie, origin: t.ext },
  })
  p.on('message', (m) => {
    const x = JSON.parse(String(m)) as { type: string } & ComputerSnapshot
    if (x.type === 'computer.changed') seen.push(x)
  })
  await vi.waitFor(() => expect(seen).toMatchObject([{ asks: [], uses: [] }]))

  const going = t.want(5000)
  const ask = await vi.waitFor(() => {
    const a = latest(w)?.asks[0]
    if (!a) throw new Error('no card')
    return a
  })
  expect(ask).toMatchObject({ kind: 'use', app: { name: 'Numbers' }, session: { hostId: t.hostId, sessionId: 's1' } })
  await vi.waitFor(() => expect(seen.at(-1)!.asks).toHaveLength(1))

  const answer = `/api/v1/computer/asks/${ask.id}/answer`
  expect((await t.ui('POST', answer, { allow: true }, t.cliToken)).status).toBe(401)
  expect((await t.cli(answer, { allow: true })).status).toBe(404)
  expect((await t.phone('POST', answer, { allow: 'yes' })).status).toBe(400)
  expect((await t.phone('POST', answer, { allow: true })).status).toBe(403)
  await t.ui('PUT', '/api/v1/admin-lock/pin', { pin: '482913' })
  const { body } = await t.phone<Unlocked>('POST', '/api/v1/unlock/pin', { pin: '482913' })
  const grant = { [UNLOCK_HEADER]: body.token }
  expect((await t.phone('POST', answer, { allow: true }, grant)).status).toBe(200)
  expect((await going).body.state).toBe('allowed')
  expect((await t.phone('POST', answer, { allow: true }, grant)).status).toBe(404)
  await vi.waitFor(() => expect(latest(w)).toMatchObject({ asks: [], uses: [{ state: 'allowed' }] }))

  const stop = { hostId: t.hostId, sessionId: 's1' }
  expect((await t.phone('POST', '/api/v1/computer/stop', stop)).status).toBe(200)
  await vi.waitFor(() => expect(latest(w)).toMatchObject({ asks: [], uses: [] }))
  const r = await t.cli('/computer/read', { me: 's1', app: 'Numbers', shot: false })
  expect(r).toMatchObject({ status: 403 })
  expect(r.body.message).toContain('stopped')
  w.ws.close()
  p.close()
})

test('a refusal is changed to allowed on the screen', async () => {
  const t = await server()
  await t.ui('POST', `/api/v1/hosts/${t.hostId}/computer`, {})
  const w = await screen(t.s.url)
  await t.want()
  const { id } = await vi.waitFor(() => latest(w)!.asks[0]!)
  await t.ui('POST', `/api/v1/computer/asks/${id}/answer`, { allow: false })
  expect((await t.want()).status).toBe(403)
  const use = await vi.waitFor(() => latest(w)!.uses[0]!)
  expect(use.state).toBe('denied')
  expect((await t.ui('POST', `/api/v1/computer/uses/${use.id}/permit`)).status).toBe(200)
  expect((await t.want()).body.state).toBe('allowed')
  w.ws.close()
})

test('an unlocked phone can inspect and revoke app control but only the local window can enable it', async () => {
  const t = await server()
  const path = `/api/v1/hosts/${t.hostId}/computer`
  for (const m of ['GET', 'POST', 'DELETE'])
    expect(await t.phone(m, path, m === 'GET' ? undefined : {}), m).toMatchObject({
      status: 403,
      body: { code: 'locked' },
    })
  expect((await t.ui<HostComputer>('GET', path)).body).toEqual({ on: false })

  await t.ui('PUT', '/api/v1/admin-lock/pin', { pin: '482913' })
  const { body } = await t.phone<Unlocked>('POST', '/api/v1/unlock/pin', { pin: '482913' })
  const unlocked = { [UNLOCK_HEADER]: body.token }
  const policy = path + '/policies'
  const rule = { appId: 'com.example.test', mode: 'read' }
  for (const method of ['GET', 'POST']) {
    const payload = method === 'GET' ? undefined : rule
    expect((await t.phone(method, policy, payload)).status).toBe(403)
    expect((await t.ui(method, policy, payload, t.cliToken)).status).toBe(401)
  }
  expect((await t.phone('POST', policy, rule, unlocked)).status).toBe(200)
  expect(await t.phone('GET', policy, undefined, unlocked)).toMatchObject({ status: 200, body: { rules: [rule] } })
  expect(await t.phone('POST', path, {}, unlocked)).toMatchObject({ status: 403, body: { code: 'forbidden' } })
  expect((await t.ui('POST', path, {})).status).toBe(200)
  expect((await t.ui<HostComputer>('GET', path)).body).toEqual({ on: true })
  expect(await t.phone('DELETE', path, undefined, unlocked)).toEqual({ status: 200, body: {} })
  expect(await t.phone('GET', path, undefined, unlocked)).toEqual({ status: 200, body: { on: false } })
})

test('a settings error is told by code, and turning it off ends the permission', async () => {
  const t = await server()
  const path = `/api/v1/hosts/${t.hostId}/computer`
  expect(await t.ui('GET', '/api/v1/hosts/none/computer')).toEqual({ status: 200, body: { on: false } })
  expect((await t.ui('POST', path, { code: 'untrusted' })).status).toBe(400)
  expect((await t.ui('GET', path)).body).toEqual({ on: false })
  await t.ui('POST', path, {})
  const w = await screen(t.s.url)
  await t.want()
  await vi.waitFor(() => expect(latest(w)!.asks).toHaveLength(1))
  expect(await t.ui('DELETE', path)).toEqual({ status: 200, body: {} })
  await vi.waitFor(() => expect(latest(w)!.asks).toEqual([]))
  w.ws.close()
})

test('closing the chat removes the card, and nothing is sent again when nothing changed', async () => {
  const t = await server()
  await t.ui('POST', `/api/v1/hosts/${t.hostId}/computer`, {})
  const w = await screen(t.s.url)
  await t.want()
  await vi.waitFor(() => expect(latest(w)!.asks).toHaveLength(1))
  const n = w.ofType('computer.changed').length
  t.agents(['s1', 's2'])
  await vi.waitFor(() => expect(w.ofType('agents.changed').at(-1)!.sessions).toHaveLength(2))
  expect(w.ofType('computer.changed')).toHaveLength(n)
  t.agents(['s2'])
  await vi.waitFor(() => expect(latest(w)!.asks).toEqual([]))
  w.ws.close()
})

test('one alert per card, holding the chat to open when tapped', async () => {
  const t = await server()
  await t.ui('POST', `/api/v1/hosts/${t.hostId}/computer`, {})
  const w = await screen(t.s.url)
  await t.want()
  await t.want()
  await vi.waitFor(() => expect(w.ofType('alert')).toHaveLength(1))
  expect(w.ofType('alert')[0]!.alert).toMatchObject({
    kind: 'needsYou',
    name: 'Table chat',
    ask: 'use',
    chat: { hostId: t.hostId, sessionId: 's1' },
  })
  expect(JSON.stringify(w.ofType('alert'))).not.toContain('"tidy the table"')
  w.ws.close()
})

test('the CLI can inspect status but cannot authorize its own pause or resume', async () => {
  const t = await routes()
  await t.allowed()
  expect(await t.call('local', '/computer/status', { me: 's1' })).toMatchObject({
    status: 200,
    body: {
      on: true,
      engine: 'ready',
      guard: 'armed',
      input: true,
      paused: false,
      accessibility: true,
      screenshots: true,
      locked: false,
      grants: [{ access: 'computer:exec' }],
    },
  })
  expect((await t.call('kept', '/computer/status', { host: 'mac' })).status).toBe(403)
  for (const action of ['stop', 'resume']) {
    expect((await t.call('local', '/computer/request', { action })).status).toBe(403)
    expect((await t.call('local', '/computer/' + action, {})).status).toBe(404)
  }
  expect(t.c.snapshot().uses).toHaveLength(1)
})

test('only authenticated screens can pause all chats or resume directly', async () => {
  const t = await server()
  for (const action of ['pause', 'resume']) {
    const path = '/api/v1/computer/' + action
    expect((await t.ui('POST', path, {}, t.cliToken)).status).toBe(401)
    expect((await t.ui('POST', path, {})).status).toBe(200)
    expect((await t.cli('/computer/status', {})).body).toMatchObject({ on: false, paused: action === 'pause' })
  }
})
