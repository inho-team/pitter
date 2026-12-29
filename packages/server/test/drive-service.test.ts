import { Hono } from 'hono'
import { test, expect, vi } from 'vitest'
import { driveFolder, type DriveItem, type DriveQuery } from '@pitter/protocol'
import { DriveService } from '../src/connections/drive-service.js'
import { driveFiles, mountDrive } from '../src/connections/drive-routes.js'

test('without a Drive provider, file requests stay unavailable', async () => {
  const app = new Hono()
  mountDrive(app, undefined)
  const response = await app.request('/api/v1/drive/files', { method: 'POST' })
  expect(response.status).toBe(404)
  expect(await response.json()).toMatchObject({ code: 'not_found' })
})

function fixture() {
  const folder = (id: string): DriveItem => ({ id, name: id, mimeType: driveFolder, version: '1' })
  const doc = (id: string, parent: string): DriveItem => ({
    id,
    name: 'report',
    mimeType: 'text/plain',
    parents: [parent],
    version: '1',
  })
  const items: Record<string, DriveItem> = {
    a: folder('a'),
    b: folder('b'),
    other: folder('other'),
    first: doc('first', 'a'),
    second: doc('second', 'a'),
    outside: doc('outside', 'other'),
    link: { ...doc('link', 'a'), shortcutDetails: { targetId: 'outside' } },
  }
  let grants: unknown = []
  const confirm = vi.fn(async () => true)
  const requests: URL[] = []
  const writes: string[] = []
  const request = vi.fn(async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer fixture')
    const url = new URL(String(input))
    requests.push(url)
    const id = url.pathname.split('/').at(-1)!
    if (init?.method === 'POST' && url.pathname.includes('/upload/')) {
      return new Response(null, { headers: { location: 'https://www.googleapis.com/session?upload_id=private' } })
    }
    if (init?.method === 'PUT') {
      writes.push(await new Response(init.body).text())
      return Response.json({ ...items.first, size: '5' })
    }
    if (init?.method === 'PATCH') writes.push(id)
    if (url.searchParams.get('alt') === 'media') return new Response('hello')
    if (id === 'files')
      return Response.json({ files: [items.first, items.second, items.link, items.outside], nextPageToken: 'next' })
    return Response.json(items[id])
  })
  const login = {
    connect: vi.fn(),
    disconnect: vi.fn(),
    token: async () => 'fixture',
    confirm,
    status: () => ({ connected: true }),
  }
  const service = new DriveService(
    login,
    {
      getSetting: <T>() => grants as T,
      setSetting: (_key: string, value: unknown) => {
        grants = value
      },
    },
    request,
  )
  const app = new Hono()
  mountDrive(app, service)
  app.post('/agent', (c) => driveFiles(c, service, 'agent'))
  const send = (q: DriveQuery, path = '/agent') => app.request(path, { method: 'POST', body: JSON.stringify(q) })
  const grant = (id: string, mode: 'read' | 'upload' | 'off') =>
    send({ action: 'grant', id, mode }, '/api/v1/drive/files')
  return { items, confirm, requests, writes, request, send, grant, app }
}

test('only the host grants folders, agent listings are scoped and permission removal applies immediately', async () => {
  const { request, send, grant, requests } = fixture()
  expect((await send({ action: 'grant', id: 'a', mode: 'upload' })).status).toBe(403)
  expect((await send({ action: 'info', id: 'first' })).status).toBe(403)
  expect(request).not.toHaveBeenCalled()
  expect((await grant('a', 'read')).status).toBe(200)
  const r = await send({ action: 'ls', id: 'a', search: "a'b", page: 'page' })
  expect(await r.json()).toMatchObject({ files: [{ id: 'first' }, { id: 'second' }], nextPageToken: 'next' })
  expect(requests.at(-1)?.searchParams.get('q')).toContain("name contains 'a\\'b'")
  expect(requests.at(-1)?.searchParams.get('pageToken')).toBe('page')
  expect((await send({ action: 'ls', id: 'a', view: 'trash' })).status).toBe(403)
  expect((await send({ action: 'info', id: 'link' })).status).toBe(403)
  expect((await send({ action: 'download', id: 'first' })).status).toBe(200)
  expect((await send({ action: 'trash', id: 'first' })).status).toBe(403)
  await grant('a', 'off')
  expect((await send({ action: 'info', id: 'first' })).status).toBe(403)
})

test('move checks both ends, a declined request or stale approval never changes the item', async () => {
  const { grant, send, confirm, items, writes } = fixture()
  await grant('a', 'upload')
  const move = { action: 'move', id: 'first', to: 'b' } as const
  expect((await send(move)).status).toBe(403)
  expect(confirm).not.toHaveBeenCalled()
  await grant('b', 'upload')
  confirm.mockResolvedValueOnce(false)
  expect((await send(move)).status).toBe(403)
  confirm.mockImplementationOnce(async () => {
    items.first = { ...items.first!, version: '2' }
    return true
  })
  expect((await send(move)).status).toBe(403)
  expect(writes).toEqual([])
  expect((await send(move)).status).toBe(200)
  expect(writes).toEqual(['first'])
  expect(confirm).toHaveBeenCalledTimes(3)
})
test('upload streams into a Google session without returning the session URL or token', async () => {
  const { app, grant, writes } = fixture()
  await grant('a', 'upload')
  const res = await app.request('/agent', {
    method: 'POST',
    body: 'hello',
    headers: {
      'content-length': '5',
      'x-pitter-drive': encodeURIComponent(JSON.stringify({ action: 'upload', id: 'a', name: 'report', size: 5 })),
    },
  })
  expect(res.status).toBe(200)
  expect(writes).toEqual(['hello'])
  expect(await res.text()).not.toMatch(/fixture|private|upload_id/)
})
test.each([
  [400, 400, 'bad_request'],
  [401, 403, 'forbidden'],
  [403, 403, 'forbidden'],
  [429, 502, 'internal'],
  [503, 502, 'internal'],
] as const)('maps upstream %i without leaking the response', async (status, expected, code) => {
  const { request, send } = fixture()
  request.mockResolvedValueOnce(new Response('private', { status }))
  const r = await send({ action: 'ls', id: 'root' }, '/api/v1/drive/files')
  expect(r.status).toBe(expected)
  const body = await r.text()
  expect(body).not.toContain('private')
  expect(JSON.parse(body)).toMatchObject({ code })
})
test('an agent cannot redirect uploads by ID, alias, metadata injection or shortcut', async () => {
  const { items, app, grant, confirm, writes, send } = fixture()
  await grant('a', 'upload')
  items.alias = { ...items.outside!, id: 'other' }
  items.folderLink = { ...items.link!, id: 'folderLink', shortcutDetails: { targetId: 'other' } }
  for (const id of ['folderLink', 'outside', 'other', 'alias', '../a', 'a?fields=*']) {
    const res = await app.request('/agent', {
      method: 'POST',
      body: 'hello',
      headers: {
        'content-length': '5',
        'x-pitter-drive': encodeURIComponent(
          JSON.stringify({ action: 'upload', id, name: 'report', size: 5, parents: ['a'] }),
        ),
      },
    })
    expect(res.ok).toBe(false)
  }
  expect((await send({ action: 'move', id: 'first', to: 'folderLink' })).ok).toBe(false)
  expect((await send({ action: 'mkdir', id: 'folderLink', name: 'new' })).ok).toBe(false)
  expect(confirm).not.toHaveBeenCalled()
  expect(writes).toEqual([])
})

test('review: a renamed destination invalidates a pending move approval', async () => {
  const { grant, send, confirm, items, writes } = fixture()
  await grant('a', 'upload')
  await grant('b', 'upload')
  confirm.mockImplementationOnce(async () => {
    items.b = { ...items.b!, name: 'changed', version: '2' }
    return true
  })
  expect((await send({ action: 'move', id: 'first', to: 'b' })).status).toBe(403)
  expect(writes).toEqual([])
})

test('review: revoking a grant interrupts pending file access', async () => {
  const { grant, send, request, requests, items } = fixture()
  await grant('a', 'read')
  request.mockImplementationOnce(async () => {
    await grant('a', 'off')
    return Response.json(items.first)
  })
  expect((await send({ action: 'download', id: 'first' })).status).toBe(403)
  expect(requests.some((url) => url.searchParams.get('alt') === 'media')).toBe(false)
})

test('review: a file moved outside the grant while checking its ancestors cannot be downloaded', async () => {
  const { grant, send, items, requests, request } = fixture()
  await grant('a', 'read')
  request.mockImplementationOnce(async () => {
    const original = Response.json(items.first)
    items.first = { ...items.first!, parents: ['other'], version: '2' }
    return original
  })
  expect((await send({ action: 'download', id: 'first' })).status).toBe(403)
  expect(requests.some((url) => url.searchParams.get('alt') === 'media')).toBe(false)
})

test.each(['%', '%7B', '', encodeURIComponent('{"action":"wrong"}')])(
  'malformed Drive metadata returns a client error without sending a request: %s',
  async (encoded) => {
    const { app, request } = fixture()
    const res = await app.request('/api/v1/drive/files', {
      method: 'POST',
      headers: { 'x-pitter-drive': encoded },
      body: JSON.stringify({ action: 'ls', id: 'root' }),
    })
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ code: 'bad_request' })
    expect(request).not.toHaveBeenCalled()
  },
)

test('invalid Drive JSON and mismatched upload lengths fail before upload', async () => {
  const { app, request } = fixture()
  const path = '/api/v1/drive/files'
  expect((await app.request(path, { method: 'POST', body: '{' })).status).toBe(400)
  const meta = { action: 'upload', id: 'a', name: 'report', size: 5 }
  const res = await app.request(path, {
    method: 'POST',
    headers: { 'content-length': '3', 'x-pitter-drive': encodeURIComponent(JSON.stringify(meta)) },
    body: 'abc',
  })
  expect(res.status).toBe(400)
  expect(request).not.toHaveBeenCalled()
})
