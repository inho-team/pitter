import { randomUUID } from 'node:crypto'
import { Hono } from 'hono'
import { test, expect, vi } from 'vitest'
import { Peers, mountPeerTransport } from '../src/remote/peers.js'
import { tempStore } from './temp-store.js'
const origin = 'https://alpha.tail1.ts.net:47843'
const box = { seal: async (s: string) => Buffer.from(s), open: async (b: Buffer) => b.toString() }
function fixture() {
  const store = tempStore(),
    log = vi.fn(),
    peers = new Peers(store, box, undefined, log)
  const app = new Hono()
  mountPeerTransport(app, peers)
  const id = randomUUID()
  const { invite } = peers.invite(origin)
  const { token } = peers.accept({ id, target: invite.id, code: invite.code, name: 'caller' })
  const send = (items: unknown[], version?: number, credential = token, cursor = 0) =>
    app.request('/api/v1/peers/exchange', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + credential,
        ...(version ? { 'x-pitter-sync-version': String(version) } : {}),
      },
      body: JSON.stringify({ id, cursor, items }),
    })
  return { send, peers, log, store, app }
}
test('legacy responses stay strict, newer computers negotiate and isolate invalid records', async () => {
  const { send, log, store } = fixture()
  const a = tempStore()
  a.replica.enable()
  a.replica.publish('chunks', 'abcdefgh:1', { text: 'one' })
  a.replica.publish('chunks', 'abcdefgh:2', { text: 'two' })
  const [one, two] = a.replica.page(0).items
  expect(await (await send([])).json()).toEqual({ items: [], cursor: 0 })
  const result = await send([one, { ...one, secret: 'private' }, two], 3)
  expect(result.status).toBe(200)
  expect(await result.json()).toMatchObject({ version: 2, rejected: 1, cursor: 2 })
  expect(store.replica.documents('chunks')).toHaveLength(2)
  expect(log).toHaveBeenCalledTimes(1)
  expect(JSON.stringify(log.mock.calls)).not.toContain('private')
})
test('logs each error class once without input or tokens', async () => {
  const { send, log, app, store } = fixture()
  for (let i = 0; i < 2; i++) {
    expect((await send([], 2, 'private')).status).toBe(403)
    expect((await send(Array(33).fill('private'), 2)).status).toBe(400)
  }
  expect(
    (
      await app.request('/api/v1/peers/exchange', {
        method: 'POST',
        headers: { 'content-length': String(9 * 1024 * 1024) },
        body: '{}',
      })
    ).status,
  ).toBe(413)
  vi.spyOn(store.replica, 'apply').mockImplementationOnce(() => {
    throw Error('private')
  })
  expect((await send([], 2)).status).toBe(500)
  expect(log).toHaveBeenCalledTimes(4)
  expect(JSON.stringify(log.mock.calls)).not.toContain('private')
})
test('both pairing directions cap the group at 64 links', async () => {
  const { peers } = fixture()
  function accept() {
    const { invite } = peers.invite(origin)
    return peers.accept({ id: randomUUID(), target: invite.id, code: invite.code, name: 'caller' })
  }
  for (let i = 1; i < 64; i++) accept()
  expect(peers.status().peers).toHaveLength(64)
  expect(accept).toThrow('Cannot add link')
  await expect(peers.join({ id: randomUUID(), code: 'ABCDEFGH', address: origin })).rejects.toThrow('Cannot join')
})

test('one offline or partially synced neighbor holds back deletion compaction', async () => {
  const { peers, store, send } = fixture()
  const compact = vi.spyOn(store.replica, 'compact')
  const id = randomUUID()
  const { invite } = peers.invite(origin)
  const { token } = peers.accept({ id, target: invite.id, code: invite.code, name: 'second' })
  store.replica.publish('chunks', 'abcdefgh:1', { text: 'temporary' })
  store.replica.publish('chunks', 'abcdefgh:1')
  const { cursor } = store.replica.page(0)
  await send([], 2)
  await send([], 2, undefined, cursor)
  expect(compact).not.toHaveBeenCalled()
  peers.receive({ id, cursor: 0, items: [] }, token, 2)
  peers.receive({ id, cursor, items: [] }, token, 2, true)
  expect(compact).not.toHaveBeenCalled()
  peers.receive({ id, cursor, items: [] }, token, 2)
  expect(compact).toHaveBeenCalledWith(cursor)
})

test('a caller accepts a legacy packet and advances beyond an unsupported document', async () => {
  const a = tempStore(),
    b = tempStore()
  const listener = new Peers(a, box)
  const { invite } = listener.invite(origin)
  a.replica.publish('chunks', 'abcdefgh:1', { text: 'shared' })
  const cursors: number[] = []
  const caller = new Peers(b, box, async (url, input, _signal, token) => {
    if (url.endsWith('/claim')) return listener.accept(input)
    const body = input as { cursor: number; action?: string }
    const reply = listener.receive(input, token!)
    if (body.action) return reply
    cursors.push(body.cursor)
    if ('items' in reply && !body.cursor) return { ...reply, items: [{ future: true }, ...reply.items] }
    return reply
  })
  try {
    await caller.join(invite)
    await vi.waitFor(() => expect(cursors).toEqual([0, 1, 1]))
    expect(b.replica.documents('chunks')).toEqual(a.replica.documents('chunks'))
    expect(b.getSetting('peer.links.v1', [])).toMatchObject([{ received: 1, sent: 1, downloadGap: true }])
  } finally {
    caller.close()
    listener.close()
  }
})
