import { remotePorts } from '../src/projects/project-ports.js'
import { Hono } from 'hono'
import { afterEach, expect, test, vi } from 'vitest'
import { FILE_CHUNK_BYTES } from '../src/orca/client.js'
import { OFFICE_LIMIT, type FileGrant } from '@pitter/protocol'
import { mountFilePreviews } from '../src/git/file-preview.js'
import { fakeOrca } from './fake-orca.js'

afterEach(() => vi.restoreAllMocks())

async function fixture(size = 10) {
  const { deps } = fakeOrca()
  const { connection: conn } = await deps.pairFromCode('fixture')
  const app = new Hono()
  const reads: string[] = []
  deps.files.chunk = async (_, wt, { path, length, offset }) => {
    expect(length).toBeLessThanOrEqual(FILE_CHUNK_BYTES)
    reads.push([wt, path, offset, length].join(':'))
    return { size, bytes: new Uint8Array(Math.max(0, Math.min(length, size - offset))).fill(65) }
  }
  app.use('/api/*', async (c, next) => (c.req.header('authorization') === 'mock' ? next() : c.body(null, 401)))
  const revoke = mountFilePreviews(
    app,
    {
      gitFor: (id) => {
        expect(id).toBe('remote')
        return remotePorts(conn, deps)
      },
    },
    () => 'phone',
  )
  const base = '/api/v1/hosts/remote/files/preview'
  const post = (data: object, suffix = '') =>
    app.request(base + suffix, {
      method: 'POST',
      headers: { authorization: 'mock', 'content-type': 'application/json' },
      body: JSON.stringify(data),
    })
  const issue = async (path: string) => {
    const response = await post({ worktree: 'wt', path })
    const { token } = (await response.json()) as FileGrant
    expect(token).toMatch(/^[0-9a-f]{48}$/)
    return { url: '/file-preview/' + token, token }
  }
  return { app, reads, post, issue, base, revoke }
}

test('malformed lease actions cannot revoke an open preview', async () => {
  const { issue, post, app } = await fixture()
  const { token, url } = await issue('open.png')
  expect((await post({ token, close: 'false' }, '/lease')).status).toBe(400)
  expect((await app.request(url)).status).toBe(200)
})

test('only authenticated calls can issue grants, and the URL cannot change host, worktree or path', async () => {
  const { app, post, reads, issue, base } = await fixture()
  expect((await app.request(base, { method: 'POST' })).status).toBe(401)
  for (const path of ['../x', '/x', 'C:/x', '.git/config', 'a\\..\\b'])
    expect((await post({ worktree: 'wt', path })).status).toBe(400)
  const { url, token } = await issue('한 글.flac')
  const r = await app.request(url + '?path=another&worktree=no', { headers: { Range: 'bytes=2-4' } })
  expect(r.status).toBe(206)
  expect(await r.text()).toBe('AAA')
  expect(reads).toEqual(['wt:한 글.flac:0:1', 'wt:한 글.flac:2:3'])
  expect(r.headers.get('accept-ranges')).toBe('bytes')
  expect(r.headers.get('content-range')).toBe('bytes 2-4/10')
  expect(r.headers.get('content-type')).toBe('audio/flac')
  expect(r.headers.get('cache-control')).toContain('no-store')
  expect(r.headers.get('content-security-policy')).toContain('sandbox')
  expect(r.headers.get('x-content-type-options')).toBe('nosniff')
  expect((await app.request(url, { headers: { Range: 'bytes=20-' } })).status).toBe(416)
  expect((await app.request(url + '?download=1')).headers.get('content-disposition')).toContain(
    encodeURIComponent('한 글.flac'),
  )
  expect((await post({ token, close: true }, '/lease')).status).toBe(204)
  expect((await app.request(url)).status).toBe(404)
})

test('range streaming uses bounded reads and expires even without explicit revocation', async () => {
  const { app, issue, reads } = await fixture(FILE_CHUNK_BYTES + 7)
  const { url } = await issue('large.mov')
  const response = await app.request(url, { headers: { Range: 'bytes=0-' } })
  expect((await response.arrayBuffer()).byteLength).toBe(FILE_CHUNK_BYTES + 7)
  expect(reads.at(-1)).toBe('wt:large.mov:' + FILE_CHUNK_BYTES + ':7')
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 310000)
  expect((await app.request(url)).status).toBe(404)
})

test('Office Range requests cannot evade the input limit or malformed archive check', async () => {
  for (const [size, status] of [
    [OFFICE_LIMIT + 1, 413],
    [10, 422],
  ] as const) {
    const { app, issue, reads } = await fixture(size)
    const { url } = await issue('bad.xlsx')
    expect((await app.request(url, { headers: { Range: 'bytes=0-1' } })).status).toBe(status)
    if (size > OFFICE_LIMIT) expect(reads).toHaveLength(1)
  }
})

test('device removal invalidates its active grants', async () => {
  const { app, issue, revoke } = await fixture()
  const { url } = await issue('track.mp3')
  revoke('another')
  expect((await app.request(url)).status).toBe(200)
  revoke('phone')
  expect((await app.request(url)).status).toBe(404)
})
