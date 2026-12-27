// @vitest-environment jsdom
import React, { act } from 'react'
import { beforeEach, expect, test, vi } from 'vitest'
import { API_VERSION } from '@pitter/protocol'
import { advance, appState, input, pending, render, route, transition, type } from './native'
import { Socket, sockets } from './provider-socket'
import { Drafts } from '../src/state/drafts'
import { EMPTY } from '../src/state/lists'
import { Rooms } from '../src/state/rooms'

const vault = { load: vi.fn(), save: vi.fn(), clear: vi.fn() }
const drafts = Object.assign(new Drafts({ read: () => undefined, write: vi.fn(), remove: vi.fn() }), {
  clear: vi.fn(),
  save: vi.fn(),
})
const clearOutbox = vi.fn()
const deviceOutbox = vi.fn(() => ({ read: () => [], write: vi.fn() }))
vi.mock('../src/state/device-outbox', () => ({ clearOutbox, deviceOutbox }))
const uploads = { clear: vi.fn() }
vi.mock('../src/connection/device-vault', () => ({ deviceVault: vault }))
vi.mock('../src/state/device-drafts', () => ({ drafts }))
vi.mock('../src/state/uploads', () => ({ uploads }))
vi.mock('expo-constants', () => ({ default: { expoConfig: { version: '1' } } }))

const credentials = { origin: 'https://unit.invalid', deviceName: 'phone', token: 'one' }
const who = { kind: 'device', appApi: API_VERSION }
const target = { origin: 'https://second.invalid', code: 'new-code' }
const next = { origin: target.origin, deviceName: 'phone', token: 'two' }
const request = vi.fn()

let ConnectionProvider, useConnection, useTalk, current, start
function Probe() {
  const value = useConnection()
  React.useLayoutEffect(() => {
    current = value
  }, [value])
  return null
}
function Chat({ id }) {
  const talk = useTalk({ hostId: 'h', sessionId: id })
  return <span>{talk.phase}</span>
}
function mount(child = null) {
  return render(
    <ConnectionProvider>
      <Probe />
      {child}
    </ConnectionProvider>,
  )
}
beforeEach(async () => {
  sockets.length = 0
  vault.load.mockReset().mockResolvedValue(credentials)
  vault.save.mockReset().mockResolvedValue(undefined)
  request.mockReset().mockImplementation(async (url) => {
    if (url.endsWith('/ws-ticket'))
      return Response.json({ ticket: url.startsWith(next.origin) ? 'secondary' : 'short' })
    if (url.endsWith('/whoami')) return Response.json(who)
    throw new Error('Unexpected request ' + url)
  })
  vi.stubGlobal('fetch', request)
  vi.stubGlobal('WebSocket', Socket)
  // Leave the room polling loop to its own tests. Verify the provider's actual start/stop boundary.
  start = vi.spyOn(Rooms.prototype, 'start').mockImplementation(() => {})
  ;({ ConnectionProvider, useConnection, useTalk } = await import('../src/connection/provider'))
})
async function connect() {
  await mount()
  expect(sockets).toHaveLength(1)
  await act(async () => sockets[0].onopen())
  expect(current.phase.kind).toBe('connected')
  return sockets[0]
}
const latest = () => sockets.at(-1)
const hosts = (state = 'connected', id = 'h') => ({ type: 'hosts.changed', hosts: [{ id, state }] })
const message = (m) => act(async () => latest().message(m))
const disconnected = (code) => act(async () => latest().onclose({ code }))

test('the vault resolves before either the authenticated probe or socket opens', async () => {
  const loaded = pending()
  vault.load.mockReturnValueOnce(loaded.promise)
  await mount()
  expect(current.session.kind).toBe('loading')
  expect(request).not.toHaveBeenCalled()
  expect(sockets).toHaveLength(0)
  await act(async () => loaded.resolve(credentials))
  expect(current.session).toEqual({ kind: 'paired', credentials })
  expect(request).toHaveBeenCalledWith(
    'https://unit.invalid/api/v1/whoami',
    expect.objectContaining({
      method: 'GET',
      credentials: 'omit',
      headers: { authorization: 'Bearer one' },
    }),
  )
  expect(latest().url).toBe('wss://unit.invalid/api/v1/ws?ticket=short')
  expect(latest().headers).toBeUndefined()
  expect(request).toHaveBeenCalledWith(
    'https://unit.invalid/api/v1/ws-ticket',
    expect.objectContaining({ method: 'POST', headers: { authorization: 'Bearer one' } }),
  )
  expect(current.phase.kind).toBe('connecting')
  expect(start).not.toHaveBeenCalled()
})
test.each(['absent', 'unreadable'])('an %s registration shows connect without deleting the vault', async (reason) => {
  if (reason === 'absent') vault.load.mockResolvedValueOnce(undefined)
  else vault.load.mockRejectedValueOnce(new Error('locked'))
  await mount()
  expect(current.session).toEqual({ kind: 'unpaired', revoked: false })
  expect(vault.clear).not.toHaveBeenCalled()
  expect(request).not.toHaveBeenCalled()
  expect(await current.leave()).toBe(true)
  expect(drafts.clear).not.toHaveBeenCalled()
})
test('automatic retries preserve the first disconnect time until a socket actually opens', async () => {
  const first = await connect()
  const closed = vi.spyOn(current.live, 'closed')
  const stop = vi.spyOn(current.rooms, 'stop')
  await advance(101)
  const at = Date.now()
  await disconnected(1006)
  expect(first.close).toHaveBeenCalledOnce()
  expect(current.phase).toEqual({ kind: 'offline', reason: 'unreachable' })
  expect(closed).toHaveBeenCalledOnce()
  expect(stop).toHaveBeenCalledOnce()
  expect(current.seenAt).toBe(at)
  request.mockRejectedValueOnce(new Error('wifi down'))
  await advance(250)
  expect(current.seenAt).toBe(at)
  expect(sockets).toHaveLength(1)
  await advance(500)
  expect(sockets).toHaveLength(2)
  expect(current.phase.kind).toBe('offline')
  expect(current.seenAt).toBe(at)
  await act(async () => latest().onopen())
  expect(current.phase.kind).toBe('connected')
  expect(current.seenAt).toBeUndefined()
  expect(start).toHaveBeenCalledTimes(2)
})
test('manual retry skips the delay, retaining stale data until the connection opens', async () => {
  await connect()
  await message({ type: 'tickets.changed', tickets: [{ id: 't' }] })
  await disconnected(1006)
  const at = current.seenAt
  await advance(10)
  await act(async () => current.retry())
  expect(current.phase.kind).toBe('connecting')
  expect(current.seenAt).toBe(at)
  expect(current.lists.tickets).toEqual([{ id: 't' }])
  await advance(250)
  expect(sockets).toHaveLength(2)
  await act(async () => latest().onopen())
  expect(current.seenAt).toBeUndefined()
})
test('short background keeps the live socket and subscriptions after a single wake probe', async () => {
  const first = await connect()
  const resumed = vi.spyOn(current.rooms, 'resume')
  first.send.mockClear()
  const closed = vi.spyOn(current.live, 'closed')
  const stopped = vi.spyOn(current.rooms, 'stop')
  await transition('inactive')
  await transition('background')
  expect(first.close).not.toHaveBeenCalled()
  expect(drafts.save).toHaveBeenCalledOnce()
  await advance(30000)
  await transition('active')
  await transition('active')
  expect(first.send.mock.calls.map(([data]) => JSON.parse(data))).toEqual([{ v: 1, type: 'connection.probe' }])
  expect(resumed).not.toHaveBeenCalled()
  await message({ v: 1, type: 'connection.alive' })
  expect(resumed).toHaveBeenCalledOnce()
  await advance(10000)
  expect(closed).not.toHaveBeenCalled()
  expect(stopped).not.toHaveBeenCalled()
  expect(request).toHaveBeenCalledTimes(2)
  expect(sockets).toHaveLength(1)
  expect(current.seenAt).toBeUndefined()
})

test('a silent wake probe rechecks credentials and reattaches a mounted chat once', async () => {
  const first = await connect()
  await mount(<Chat id="s" />)
  request.mockResolvedValueOnce(Response.json([]))
  await message(hosts())
  await transition('background')
  await transition('active')
  await advance(3000)
  expect(first.close).toHaveBeenCalledOnce()
  expect(sockets).toHaveLength(2)
  expect(request.mock.calls.slice(-2).map(([url]) => new URL(url).pathname)).toEqual([
    '/api/v1/whoami',
    '/api/v1/ws-ticket',
  ])
  await act(async () => latest().onopen())
  request.mockResolvedValueOnce(Response.json([]))
  await message(hosts())
  expect(latest().send.mock.calls.map(([data]) => JSON.parse(data).type)).toEqual(['asks.watch', 'agent.attach'])
})

test('a background cold start waits for activation and unmount removes its listener', async () => {
  appState.currentState = 'background'
  await mount()
  expect(request).not.toHaveBeenCalled()
  await transition('active')
  expect(sockets).toHaveLength(1)
  await render(null)
  expect(latest().close).toHaveBeenCalledOnce()
  await transition('background')
  await transition('active')
  expect(drafts.save).not.toHaveBeenCalled()
  expect(request).toHaveBeenCalledTimes(2)
})
test('revocation drops lists, diagnosis, conversations, drafts and pending uploads without retry', async () => {
  await connect()
  const clearLive = vi.spyOn(current.live, 'clear')
  const clearRooms = vi.spyOn(current.rooms, 'clear')
  await message({ type: 'tickets.changed', tickets: [{ id: 't' }] })
  await message({ type: 'tickets.changed', tickets: null })
  expect(current.problem).toBe('tickets.changed')
  expect(current.lists.tickets).toHaveLength(1)
  await disconnected(4401)
  expect(current.session).toEqual({ kind: 'unpaired', revoked: true })
  expect(current.lists).toBe(EMPTY)
  expect(current.problem).toBeUndefined()
  expect(current.seenAt).toBeUndefined()
  for (const fn of [clearLive, clearRooms, drafts.clear, uploads.clear, clearOutbox, vault.clear])
    expect(fn).toHaveBeenCalledOnce()
  await advance(30000)
  expect(request).toHaveBeenCalledTimes(2)
})
test.each([true, false])('leave closes before deleting, even when the server is reachable=%s', async (reachable) => {
  const socket = await connect()
  const reply = pending()
  request.mockReturnValueOnce(reply.promise)
  let leave
  await act(async () => {
    leave = current.leave()
  })
  expect(socket.close).toHaveBeenCalledOnce()
  expect(socket.onclose).toBeNull()
  expect(request).toHaveBeenLastCalledWith(
    credentials.origin + '/api/v1/pair',
    expect.objectContaining({ method: 'DELETE', headers: { authorization: 'Bearer one' } }),
  )
  expect(vault.clear).not.toHaveBeenCalled()
  await act(async () => {
    if (reachable) reply.resolve(Response.json({ ok: true }))
    else reply.reject(new Error('offline'))
    expect(await leave).toBe(reachable)
  })
  expect(current.session).toEqual({ kind: 'unpaired', revoked: false })
  expect(vault.clear).toHaveBeenCalledOnce()
  expect(uploads.clear).toHaveBeenCalledOnce()
  expect(clearOutbox).toHaveBeenCalledOnce()
  await transition('active')
  expect(sockets).toHaveLength(1)
})
test('claim first persists the new token, then switches connections and detaches the previous socket', async () => {
  const old = await connect()
  await message({ type: 'tickets.changed', tickets: [{ id: 'old-account' }] })
  const saved = pending()
  vault.save.mockReturnValueOnce(saved.promise)
  request.mockResolvedValueOnce(Response.json({ ...who, token: 'two' }))
  let pairing
  await act(async () => {
    pairing = current.pair(target, 'phone')
  })
  expect(request).toHaveBeenLastCalledWith(
    target.origin + '/api/v1/pair',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ code: 'new-code', name: 'phone', client: 'app' }),
    }),
  )
  expect(vault.save).toHaveBeenCalledExactlyOnceWith(next)
  expect(current.session.credentials).toEqual(credentials)
  expect(old.close).not.toHaveBeenCalled()
  await act(async () => {
    saved.resolve()
    await pairing
  })
  expect(current.session.credentials).toEqual(next)
  expect(current.lists).toEqual(EMPTY)
  expect(old.close).toHaveBeenCalledOnce()
  expect(old.onmessage).toBeNull()
  expect(old.onclose).toBeNull()
  expect(latest().url).toBe('wss://second.invalid/api/v1/ws?ticket=secondary')
  expect(latest().headers).toBeUndefined()
  expect(vault.clear).not.toHaveBeenCalled()
})
test('an invalid pairing code propagates the server error without replacing the session', async () => {
  const socket = await connect()
  request.mockResolvedValueOnce(Response.json({ code: 'expired', message: 'Expired' }, { status: 400 }))
  await expect(current.pair(target, 'phone')).rejects.toMatchObject({ reason: 'refused', code: 'expired' })
  expect(vault.save).not.toHaveBeenCalled()
  expect(current.session.credentials).toEqual(credentials)
  expect(socket.close).not.toHaveBeenCalled()
})
test('a vault write failure prevents starting a connection with an unsaved token', async () => {
  vault.load.mockResolvedValueOnce(undefined)
  await mount()
  request.mockResolvedValueOnce(Response.json({ ...who, token: 'two' }))
  vault.save.mockRejectedValueOnce(new Error('storage unavailable'))
  await expect(current.pair(target, 'phone')).rejects.toThrow('storage unavailable')
  expect(current.session.kind).toBe('unpaired')
  expect(sockets).toHaveLength(0)
})
test('the first connected host and each tree change fetch once, with latest reply winning', async () => {
  await connect()
  const old = pending()
  request.mockReturnValueOnce(old.promise)
  await message(hosts('offline'))
  expect(request).toHaveBeenCalledTimes(2)
  await message(hosts())
  await message(hosts())
  expect(request).toHaveBeenCalledTimes(3)
  expect(request).toHaveBeenLastCalledWith(
    credentials.origin + '/api/v1/hosts/h/tree',
    expect.objectContaining({ headers: { authorization: 'Bearer one' } }),
  )
  request.mockResolvedValueOnce(Response.json([{ id: 'new' }]))
  await message({ type: 'tree.changed', hostId: 'h' })
  expect(request).toHaveBeenCalledTimes(4)
  expect(current.lists.trees.h).toEqual({ repos: [{ id: 'new' }] })
  await act(async () => old.resolve(Response.json([{ id: 'old' }])))
  expect(current.lists.trees.h).toEqual({ repos: [{ id: 'new' }] })
  await message(hosts('offline'))
  request.mockResolvedValueOnce(Response.json([]))
  await message(hosts())
  expect(current.lists.trees.h).toEqual({ repos: [] })
})
test('manual refresh preserves a failed host’s repositories and does not invalidate another host', async () => {
  await connect()
  const other = pending()
  request.mockReturnValueOnce(other.promise)
  let reading
  await act(async () => {
    reading = current.reload('other')
  })
  request.mockResolvedValueOnce(Response.json([{ id: 'cached' }]))
  await act(async () => current.reload('h'))
  request.mockRejectedValueOnce(new Error('missing'))
  await act(async () => current.reload('h'))
  expect(current.lists.trees.h).toEqual({ repos: [{ id: 'cached' }], error: true })
  await act(async () => {
    other.resolve(Response.json([{ id: 'second' }]))
    await reading
  })
  expect(current.lists.trees.other).toEqual({ repos: [{ id: 'second' }] })
})
test('a reply that arrives after revocation cannot repopulate lists', async () => {
  await connect()
  const tree = pending()
  request.mockReturnValueOnce(tree.promise)
  await message(hosts())
  await disconnected(4401)
  await act(async () => tree.resolve(Response.json([{ id: 'stale' }])))
  expect(current.lists).toBe(EMPTY)
  await current.reload('h')
  expect(request).toHaveBeenCalledTimes(3)
})
test('extension messages pass through silently, malformed known lists record only the type until reopen', async () => {
  await connect()
  await message({ type: 'tickets.changed', tickets: [{ id: 'known' }] })
  const good = current.lists
  await message({ type: 'future.changed', secret: 'not for display' })
  expect(current.problem).toBeUndefined()
  await message({ type: 'tickets.changed', tickets: 'private content' })
  expect(current.problem).toBe('tickets.changed')
  expect(current.lists).toBe(good)
  await disconnected(1006)
  await advance(250)
  expect(current.problem).toBe('tickets.changed')
  await act(async () => latest().onopen())
  expect(current.problem).toBeUndefined()
  expect(current.lists).toBe(good)
})
test('a mounted conversation attaches only once per id and reattaches on a new socket', async () => {
  const socket = await connect()
  await mount(<Chat id="s" />)
  await mount(<Chat id="s" />)
  const sent = (s) => s.send.mock.calls.map(([data]) => JSON.parse(data)).filter((m) => m.sessionId === 's')
  expect(sent(socket)).toHaveLength(0)
  request.mockResolvedValueOnce(Response.json([]))
  await message(hosts())
  expect(sent(socket)).toHaveLength(1)
  expect(sent(socket)[0]).toMatchObject({ hostId: 'h', sessionId: 's' })
  await disconnected(1006)
  await advance(250)
  await act(async () => latest().onopen())
  expect(sent(latest())).toHaveLength(0)
  request.mockResolvedValueOnce(Response.json([]))
  await message(hosts())
  expect(sent(latest())[0].type).toBe('agent.attach')
  await mount()
  expect(sent(latest()).map((m) => m.type)).toEqual(['agent.attach', 'agent.detach'])
})

test('the provider drains a waiting chat after reconnect even without a mounted chat screen', async () => {
  await connect()
  expect(deviceOutbox).toHaveBeenCalledWith(credentials)
  await disconnected(1006)
  const ref = { hostId: 'h', sessionId: 's' }
  current.outbox.add(ref, 'offline', [])
  const reqId = current.outbox.list[0].clientId
  await advance(250)
  await act(async () => latest().onopen())
  await message(hosts())
  await message({ type: 'agent.snapshot', ...ref, working: false, items: [] })
  const messages = latest().send.mock.calls.map(([s]) => JSON.parse(s))
  expect(messages.filter((m) => m.type === 'agent.send')).toEqual([
    { v: 1, type: 'agent.send', reqId, ...ref, text: 'offline' },
  ])
  await message({ type: 'agent.done', reqId })
  expect(current.outbox.list).toEqual([])
})

test('when the server disappears the phone switches to an explicitly registered computer using its own token', async () => {
  vault.load.mockResolvedValueOnce({ ...credentials, alternates: [next] })
  await connect()
  await message(hosts('offline', 'prior-host'))
  await disconnected(1006)
  await advance(151)
  expect(current.session.credentials).toEqual(next)
  expect(current.alternates).toEqual([credentials.origin])
  expect(vault.save).toHaveBeenCalledWith({ ...next, alternates: [credentials] })
  expect(latest().url).toBe('wss://second.invalid/api/v1/ws?ticket=secondary')
  expect(latest().headers).toBeUndefined()
  expect(request).toHaveBeenLastCalledWith(
    next.origin + '/api/v1/ws-ticket',
    expect.objectContaining({
      method: 'POST',
      credentials: 'omit',
      headers: expect.objectContaining({ authorization: 'Bearer two' }),
    }),
  )
  expect(current.lists).toEqual(EMPTY)
  for (const [url, opts] of request.mock.calls) {
    if (url.startsWith(next.origin)) expect(JSON.stringify(opts)).not.toContain('Bearer one')
  }
})

test('a ticket stays on its original computer until the form closes', async () => {
  const { default: Ticket } = await import('../app/ticket/[id]')
  vault.load.mockResolvedValueOnce({ ...credentials, alternates: [next] })
  await connect()
  route.params = { id: 'new' }
  await mount(<Ticket />)
  await type('ticket.title', 'Pending ticket')
  await disconnected(1006)
  await advance(151)
  expect(current.session.credentials).toEqual(credentials)
  expect(input('ticket.title').value).toBe('Pending ticket')
  expect(vault.save).not.toHaveBeenCalled()
  await mount()
  await advance(5000)
  expect(current.session.credentials).toEqual(next)
})

test('an unsent letter pins its original computer and revocation never falls back', async () => {
  vault.load.mockResolvedValueOnce({ ...credentials, alternates: [next] })
  await connect()
  current.outbox.list = [{ state: 'waiting' }]
  await disconnected(1006)
  await advance(151)
  expect(current.session.credentials).toEqual(credentials)
  expect(sockets).toHaveLength(1)
  current.outbox.list = []
  await advance(100)
  await act(async () => latest().onopen())
  await disconnected(4401)
  await advance(500)
  expect(current.session.kind).toBe('unpaired')
  expect(request.mock.calls.some(([url]) => url.startsWith(next.origin))).toBe(false)
})

test('a failed secure write keeps the original connection and its outbox', async () => {
  vault.load.mockResolvedValueOnce({ ...credentials, alternates: [next] })
  vault.save.mockRejectedValueOnce(new Error('locked'))
  await connect()
  await disconnected(1006)
  await advance(151)
  expect(vault.save).toHaveBeenCalledOnce()
  expect(current.session.credentials).toEqual(credentials)
  expect(sockets).toHaveLength(1)
})

test('a primary that reconnects during a secure write remains the saved registration', async () => {
  vault.load.mockResolvedValueOnce({ ...credentials, alternates: [next] })
  const writing = pending()
  vault.save.mockReturnValueOnce(writing.promise)
  await connect()
  await disconnected(1006)
  await advance(251)
  await act(async () => latest().onopen())
  await act(async () => writing.resolve())
  expect(current.session.credentials).toEqual(credentials)
  expect(vault.save).toHaveBeenLastCalledWith({ ...credentials, alternates: [next] })
})

test('adding and removing a second computer keeps the current socket and stores separate registrations', async () => {
  const primary = await connect()
  request.mockResolvedValueOnce(Response.json({ ...who, token: 'two' }))
  await act(async () => current.addComputer(target, 'phone'))
  expect(current.alternates).toEqual([next.origin])
  expect(vault.save).toHaveBeenLastCalledWith({ ...credentials, alternates: [next] })
  request.mockResolvedValueOnce(Response.json({}))
  await act(async () => {
    expect(await current.removeComputer(next.origin)).toBe(true)
  })
  expect(current.alternates).toEqual([])
  expect(vault.save).toHaveBeenLastCalledWith({ ...credentials, alternates: [] })
  expect(primary.close).not.toHaveBeenCalled()
})
