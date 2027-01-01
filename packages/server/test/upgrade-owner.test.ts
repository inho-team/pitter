import { QuarantinedDatabase } from '../src/storage/recovery.js'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { EventEmitter, once } from 'node:events'
import { createServer as createHttpServer, get, type ClientRequest } from 'node:http'
import { createServer, type AddressInfo, type Server as NetServer } from 'node:net'
import { expect, onTestFinished, test, vi } from 'vitest'
import { ownProfile, retireAccess } from '../src/storage/upgrade-owner.js'
import { openStore } from '../src/storage/store.js'

vi.mock('node:http', async (original) => {
  const http = await original<typeof import('node:http')>()
  return { ...http, get: vi.fn(http.get) }
})

function directory() {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-owner-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
test('a second owner cannot start during the snapshot or while serving', async () => {
  const dir = directory()
  const release = await ownProfile(dir, true)
  try {
    await expect(ownProfile(dir, false)).rejects.toThrow('Quit Pitter')
  } finally {
    release()
  }
  ;(await ownProfile(dir, true))()
})
const TOKEN = 'fixture'
/** Serves the port recorded in cli.json. */
async function recorded(dir: string, server: NetServer) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  onTestFinished(() => void server.close())
  const { port } = server.address() as AddressInfo
  writeFileSync(join(dir, 'cli.json'), JSON.stringify({ url: 'http://127.0.0.1:' + port, token: TOKEN }))
}
const replies = (status: number, type: string, body: string) =>
  createHttpServer((_req, res) => void res.writeHead(status, { 'content-type': type }).end(body))

test('wait for the previous server of this profile to close without stopping it', async () => {
  const dir = directory()
  const owner = createHttpServer((req, res) => {
    const known = req.headers.authorization === 'Bearer ' + TOKEN
    res.writeHead(known ? 200 : 401).end(JSON.stringify(known ? { hosts: [] } : { code: 'unauthorized', message: '' }))
  })
  await recorded(dir, owner)
  await expect(ownProfile(dir, true)).rejects.toThrow('Quit Pitter')
  expect(owner.listening).toBe(true)
  owner.close()
  await once(owner, 'close')
  ;(await ownProfile(dir, true))()
})
test.each([
  ['a route the older version does not know', replies(404, 'application/json', '{"code":"not_found","message":"x"}')],
  ['a server that accepts the connection but never answers', createServer(() => {})],
])('keep waiting for %s', async (_name, server) => {
  const dir = directory()
  await recorded(dir, server)
  await expect(ownProfile(dir, true)).rejects.toThrow('Quit Pitter')
})
test.each(['EACCES', 'EMFILE', 'ETIMEDOUT', undefined])(
  'keep waiting when the port cannot be checked (%s)',
  async (code) => {
    const dir = directory()
    writeFileSync(join(dir, 'cli.json'), JSON.stringify({ url: 'http://127.0.0.1:47800', token: TOKEN }))
    vi.mocked(get).mockImplementationOnce(() => {
      const request = Object.assign(new EventEmitter(), { destroy: () => {} })
      queueMicrotask(() => request.emit('error', Object.assign(new Error('failed'), { code })))
      return request as unknown as ClientRequest
    })
    await expect(ownProfile(dir, true)).rejects.toThrow('Quit Pitter')
  },
)
test.each([
  ['a Pitter with another profile', replies(401, 'application/json', '{"code":"unauthorized","message":"x"}')],
  ['a web server that answers every path', replies(200, 'text/html', '<!doctype html>')],
  ['a server with other JSON', replies(200, 'application/json', '{"ok":true}')],
  ['a program that does not speak HTTP', createServer((socket) => void socket.end('hello\r\n'))],
  ['a program that hangs up', createServer((socket) => void socket.destroy())],
])('start although the recorded port now belongs to %s', async (_name, server) => {
  const dir = directory()
  await recorded(dir, server)
  ;(await ownProfile(dir, true))()
})
test('retire previously granted execution only once without dropping host records', () => {
  const store = openStore(directory())
  try {
    const phone = { id: 'phone', tokenHash: 'test', name: 'Phone', createdAt: 1 }
    store.saveDevice(phone)
    const tables = [store.cliDevices, store.computerLinks, store.daemons]
    for (const t of tables) t.save('h', { hostId: 'h' }, 1)
    store.setSetting('execution.grants.v1', ['previous'])
    retireAccess(store)
    expect(store.listDevices()).toEqual([])
    for (const t of tables) expect(t.list()).toEqual([])
    expect(store.getSetting('execution.grants.v1', null)).toEqual([])
    store.saveDevice(phone)
    store.setSetting('execution.grants.v1', ['new'])
    retireAccess(store)
    expect(store.listDevices()).toHaveLength(1)
    expect(store.getSetting('execution.grants.v1', null)).toEqual(['new'])
  } finally {
    store.close()
  }
})

test('a malformed legacy grant rolls back the whole retirement before opening any services', () => {
  const store = openStore(directory())
  try {
    store.saveDevice({ id: 'p', tokenHash: 'fixture', name: 'Phone', createdAt: 1 })
    store.daemons.save('bad', {}, 1)
    expect(() => retireAccess(store)).toThrow()
    expect(store.listDevices()).toHaveLength(1)
    expect(store.daemons.list()).toHaveLength(1)
  } finally {
    store.close()
  }
})

test('only an explicit start-empty decision can replace a quarantined active database', async () => {
  const dir = directory()
  openStore(dir).close()
  ;(await ownProfile(dir, true))()
  writeFileSync(join(dir, 'pitter.db'), 'damaged')
  expect(() => openStore(dir)).toThrow(QuarantinedDatabase)
  const error = await ownProfile(dir, true).catch((e: unknown) => e)
  if (!(error instanceof QuarantinedDatabase)) throw Error('Expected to offer recovery again')
  error.startEmpty()
  const release = await ownProfile(dir, true)
  try {
    openStore(dir).close()
  } finally {
    release()
  }
})
