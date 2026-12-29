import { FilePath, type TextPage } from '@pitter/protocol'
import { Hono } from 'hono'
import { expect, test } from 'vitest'
import { mountWorktreeFileRoutes, textPage } from '../src/git/file-routes.js'
import { projectPorts, type ProjectPorts } from '../src/projects/project-ports.js'
const WT = 'repo::/p/a wt'
async function rig(files: Partial<ProjectPorts['files']> = {}) {
  const ports = projectPorts({
    root: async () => {
      throw new Error('Unexpected disk access')
    },
  })
  Object.assign(ports.files, files)
  const app = new Hono()
  mountWorktreeFileRoutes(app, { gitFor: () => ports })
  const base = '/api/v1/hosts/local/files'
  const headers = { 'content-type': 'application/json' }
  return {
    bytes: (path: string, range?: string) =>
      app.request(`${base}/raw?worktree=${encodeURIComponent(WT)}&path=${encodeURIComponent(path)}`, {
        headers: range ? { range } : {},
      }),
    text: async (path: string, offset = 0) => {
      const r = await app.request(`${base}/text?worktree=${encodeURIComponent(WT)}&path=${path}&offset=${offset}`, {
        headers,
      })
      return { status: r.status, body: (await r.json()) as TextPage }
    },
    raw: (name: string, a: object, signal: AbortSignal) =>
      app.request(`${base}/${name}`, { method: 'POST', headers, body: JSON.stringify(a), signal }),
    post: async (name: string, a: object) => {
      const r = await app.request(`${base}/${name}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ worktree: WT, ...a }),
      })
      return { status: r.status, body: (await r.json()) as Record<string, unknown> }
    },
  }
}
const edit = { path: 'a.md', content: 'x\n', version: 'v1' }

test('saves against the version that was read, and answers that a changed file was not saved', async () => {
  const sent: unknown[] = []
  const { post } = await rig({
    write: async (wt, a) => {
      sent.push([wt, a])
      return a.version === 'v1' ? { state: 'saved', version: 'v2' } : { state: 'conflict', reason: 'changed' }
    },
  })
  expect(await post('write', edit)).toEqual({ status: 200, body: { state: 'saved', version: 'v2' } })
  expect((await post('write', { ...edit, version: 'old' })).body).toEqual({ state: 'conflict', reason: 'changed' })
  expect(sent[0]).toEqual([WT, edit])
})

test('sends nothing outside the worktree and nothing in .git to disk', async () => {
  let calls = 0
  const { post } = await rig({
    write: async () => {
      calls++
      return { state: 'saved', version: 'v' }
    },
  })
  const bad = [
    '',
    '/etc/x',
    '../x',
    'a/../../x',
    'a\\..\\x',
    './a',
    'a//b',
    'a/',
    'C:\\x',
    'c:x',
    '.git/config',
    '.GIT/x',
    'a\0b',
  ]
  for (const path of bad) expect((await post('write', { ...edit, path })).status, path).toBe(400)
  expect(calls).toBe(0)
  for (const path of ['a b/한글 #1.md', '.gitignore', '..a/b..', '.github/x.yml'])
    expect(FilePath.safeParse(path).success, path).toBe(true)
})

test('passes on create, rename and delete, and refuses a path that points outside', async () => {
  const sent: unknown[] = []
  const { post } = await rig({
    create: async (wt, path) => (sent.push(['create', wt, path]), { state: 'exists' }),
    createDir: async (wt, path) => (sent.push(['createDir', wt, path]), { state: 'exists' }),
    rename: async (wt, a) => (sent.push(['rename', wt, a]), { state: 'done' }),
    remove: async (wt, a) => void sent.push(['remove', wt, a]),
  })
  expect(await post('create', { path: 'a.md' })).toEqual({ status: 200, body: { state: 'exists' } })
  expect(await post('createDir', { path: 'a.md' })).toEqual({ status: 200, body: { state: 'exists' } })
  expect((await post('rename', { from: 'a.md', to: 'b/c.md' })).body).toEqual({ state: 'done' })
  expect((await post('delete', { path: 'b', folder: true })).body).toEqual({ state: 'done' })
  expect(sent).toEqual([
    ['create', WT, 'a.md'],
    ['createDir', WT, 'a.md'],
    ['rename', WT, { from: 'a.md', to: 'b/c.md' }],
    ['remove', WT, { path: 'b', folder: true }],
  ])
  const refused = [
    ['create', { path: '../a' }],
    ['createDir', { path: '../a' }],
    ['rename', { from: 'a.md', to: '/etc/x' }],
    ['rename', { from: '.git/config', to: 'a' }],
    ['delete', { path: '', folder: true }],
    ['delete', { path: 'a' }],
  ] as const
  for (const [name, a] of refused) expect((await post(name, a)).status).toBe(400)
  expect(sent).toHaveLength(4)
})

test('when the screen cuts a search, the search on the device stops too', async () => {
  let started!: () => void
  const running = new Promise<void>((r) => (started = r))
  let stopped!: () => void
  const aborted = new Promise<void>((r) => (stopped = r))
  const { raw } = await rig({
    search: (_wt, _a, signal) =>
      new Promise((_done, fail) => {
        started()
        signal!.addEventListener('abort', () => (stopped(), fail(new Error('aborted'))))
      }),
  })
  const stop = new AbortController()
  const a = { worktree: WT, query: 'x', caseSensitive: false, wholeWord: false, regex: false }
  const asked = raw('search', a, stop.signal)
  await running
  stop.abort()
  expect((await asked).status).toBeGreaterThanOrEqual(400)
  await aborted
})

test('formatting does not write the file, and outside paths and commands to run are refused', async () => {
  const requests: unknown[] = []
  const { post } = await rig({
    format: async (wt, a) => {
      requests.push([wt, a])
      return { kind: 'skipped' }
    },
  })
  const input = { path: 'a.toml', content: 'a=1' }
  expect(await post('format', input)).toEqual({ status: 200, body: { kind: 'skipped' } })
  for (const patch of [{ path: '../a' }, { path: '.git/config' }, { command: 'other' }, { version: 'v1' }])
    expect((await post('format', { ...input, ...patch })).status).toBe(400)
  expect(requests).toEqual([[WT, input]])
})

/** Like orca, gives only up to 512 KB at a time. */
const disk = (file: Uint8Array, asked: unknown[] = []) => ({
  chunk: async (_wt: string, a: { path: string; offset: number; length: number }) => {
    asked.push([a.offset, a.length])
    if (a.path === 'none.png') return undefined
    expect(a.length).toBeLessThanOrEqual(512 * 1024)
    return { bytes: Buffer.from(file.subarray(a.offset, a.offset + a.length)), size: file.length }
  },
})

test('reads the bytes of a file in several parts and gives them unchanged', async () => {
  const file = Uint8Array.from({ length: 1_300_000 }, (_, i) => i % 251)
  const { bytes } = await rig(disk(file))
  const r = await bytes('한글 폴더/shot #1.PNG')
  expect(r.status).toBe(200)
  expect(r.headers.get('content-type')).toBe('image/png')
  expect(r.headers.get('content-length')).toBe('1300000')
  expect(r.headers.get('x-content-type-options')).toBe('nosniff')
  expect(r.headers.get('content-security-policy')).toContain('sandbox')
  expect(Buffer.from(await r.arrayBuffer()).equals(Buffer.from(file))).toBe(true)
})

test('gives only the range that was asked for', async () => {
  const file = Uint8Array.from({ length: 1_300_000 }, (_, i) => i % 251)
  const asked: unknown[] = []
  const { bytes } = await rig(disk(file, asked))
  const cut = async (range: string) => {
    const r = await bytes('clip.mp4', range)
    return [r.status, r.headers.get('content-range'), Buffer.from(await r.arrayBuffer())] as const
  }
  const want = (a: number, b: number) => Buffer.from(file.subarray(a, b + 1))
  expect(await cut('bytes=10-19')).toEqual([206, 'bytes 10-19/1300000', want(10, 19)])
  expect(asked).toEqual([[10, 10]])
  expect(await cut('bytes=600000-')).toEqual([206, 'bytes 600000-1299999/1300000', want(600000, 1299999)])
  expect(await cut('bytes=-5')).toEqual([206, 'bytes 1299995-1299999/1300000', want(1299995, 1299999)])
  // A range past the end is cut at the end of the file.
  expect(await cut('bytes=1299990-9999999')).toEqual([206, 'bytes 1299990-1299999/1300000', want(1299990, 1299999)])
  expect((await cut('bytes=1300000-')).slice(0, 2)).toEqual([416, 'bytes */1300000'])
  expect((await bytes('clip.mp4', 'bytes=0-1,5-6')).status).toBe(400)
  expect((await bytes('clip.mp4', 'lines=1-2')).status).toBe(400)
})

test('missing file, empty file and a path outside the worktree', async () => {
  const { bytes } = await rig(disk(new Uint8Array()))
  expect((await bytes('none.png')).status).toBe(404)
  const empty = await bytes('empty.txt')
  expect([empty.status, empty.headers.get('content-length'), await empty.text()]).toEqual([200, '0', ''])
  expect(empty.headers.get('content-type')).toBe('application/octet-stream')
  for (const path of ['../secret', '.git/config', '/etc/passwd', 'a/../../b'])
    expect((await bytes(path)).status).toBe(400)
})

test('does not claim to have finished when the file shrinks while being read', async () => {
  let size = 1_300_000
  const { bytes } = await rig({
    chunk: async (_wt, a) => {
      const bytes = Buffer.alloc(Math.max(0, Math.min(a.length, size - a.offset)))
      const now = size
      size = 600_000
      return { bytes, size: now }
    },
  })
  const r = await bytes('big.log')
  await expect(r.arrayBuffer()).rejects.toThrow()
})

test('cuts large text at line ends into pages, and reading on gives the original text', async () => {
  const whole = Array.from({ length: 40_000 }, (_, i) => `${i} 한글과 abc 😀`).join('\n')
  const file = new TextEncoder().encode(whole)
  const { text } = await rig(disk(file))
  let [read, at, pages] = ['', 0 as number | undefined, 0]
  while (at !== undefined) {
    const { body } = await text('big.log', at)
    expect(body.size).toBe(file.length)
    if (body.next !== undefined) expect(body.content.endsWith('\n')).toBe(true)
    read += body.content
    at = body.next
    pages++
  }
  expect(pages).toBeGreaterThan(3)
  expect(read).toBe(whole)
})

test('long text without lines is cut between characters', () => {
  const file = new TextEncoder().encode('가'.repeat(10))
  // A page that was cut in the middle of 가 (3 bytes).
  const page = textPage(file.subarray(0, 8), 0, file.length)
  expect(page).toEqual({ content: '가가', size: 30, next: 6 })
  expect(textPage(file.subarray(6), 6, file.length)).toEqual({ content: '가'.repeat(8), size: 30 })
})

test('files that are not text and missing files', async () => {
  const { text } = await rig(disk(Uint8Array.from([137, 80, 78, 71, 0, 0, 1])))
  expect((await text('a.png')).body).toEqual({ content: '', size: 7, binary: true })
  expect((await text('none.png')).status).toBe(404)
  expect((await text('.git/config')).status).toBe(400)
  expect((await text('a.txt', -1)).status).toBe(400)
})
