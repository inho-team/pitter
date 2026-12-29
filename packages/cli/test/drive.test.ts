import { expect, test } from 'vitest'
import { run, USAGE } from '../src/run.js'
import { rig, REQUEST, TOKEN } from './helpers.js'
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

test('drive lists only grants by default and passes the folder ID for search', async () => {
  const r = rig({ reply: { files: [] } })
  expect(await run(['drive', 'ls'], r.io)).toBe(0)
  expect(await run(['drive', 'search', 'folder', 'report', '--page', 'next'], r.io)).toBe(0)
  expect(r.calls.map((c) => c.body)).toEqual([
    { action: 'roots' },
    { action: 'ls', id: 'folder', search: 'report', page: 'next' },
  ])
})
test('drive never overwrites a local destination or sends its path', async () => {
  const r = rig({ reply: 'sample' })
  r.io.cwd = r.dir
  const target = join(r.dir, 'report')
  writeFileSync(target, 'existing')
  expect(await run(['drive', 'download', 'doc', 'report'], r.io)).not.toBe(0)
  expect(readFileSync(target, 'utf8')).toBe('existing')
  expect(r.calls[0]?.body).toEqual({ action: 'download', id: 'doc' })
  expect(await run(['drive', 'download', 'doc', 'new'], r.io)).toBe(0)
  expect(readFileSync(join(r.dir, 'new'), 'utf8')).toBe('sample')
})

test.each(['upload', 'replace'])('drive %s sends only file bytes and public metadata', async (action) => {
  const r = rig()
  r.io.cwd = r.dir
  const bytes = Uint8Array.of(0, 255, 42, 19)
  writeFileSync(join(r.dir, 'sample.bin'), bytes)
  const sent: Request[] = []
  r.io.fetch = async (url, init) => {
    const request = new Request(url, init)
    sent.push(request)
    return Response.json({ ok: true })
  }
  expect(await run(['drive', action, 'folder', 'sample.bin'], r.io)).toBe(0)
  expect(sent).toHaveLength(1)
  const request = sent[0]!
  expect(request.headers.get('content-length')).toBe('4')
  expect(JSON.parse(decodeURIComponent(request.headers.get('x-pitter-drive')!))).toEqual({
    action,
    id: 'folder',
    ...(action === 'upload' ? { name: 'sample.bin' } : {}),
    size: 4,
  })
  expect(new Uint8Array(await request.arrayBuffer())).toEqual(bytes)
})

test('usage lists every operation behind the shared Drive files route', () => {
  for (const op of ['ls', 'info', 'search', 'download', 'upload', 'mkdir', 'replace', 'move', 'trash'])
    expect(USAGE).toContain('  pitter drive ' + op + ' ')
})

test.each([
  { args: ['ls', 'shared', '--page', 'cursor'], query: { action: 'ls', id: 'shared', page: 'cursor' } },
  { args: ['info', 'item'], query: { action: 'info', id: 'item' } },
  { args: ['move', 'item', 'target'], query: { action: 'move', id: 'item', to: 'target' } },
  { args: ['mkdir', 'target', 'Reports 2027'], query: { action: 'mkdir', id: 'target', name: 'Reports 2027' } },
  { args: ['trash', 'item'], query: { action: 'trash', id: 'item' } },
])('drive $args sends the validated operation to the authenticated local endpoint', async ({ args, query }) => {
  const reply = { files: [{ id: 'item', name: 'Report' }] }
  const r = rig({ reply })
  expect(await run(['drive', ...args], r.io)).toBe(0)
  expect(r.calls).toEqual([
    { method: 'POST', url: 'http://127.0.0.1:47800/cli/v1/drive', auth: 'Bearer ' + TOKEN, body: query },
  ])
  expect(JSON.parse(r.out())).toEqual(reply)
})

test.each([
  ['move', 'item', '../outside'],
  ['info', 'other?alt=media'],
  ['mkdir', 'folder', '   '],
  ['grant', 'folder', 'upload'],
  ['upload', 'folder', '.'],
  ['replace', 'item', '.'],
])('drive rejects invalid %s arguments before contacting the host', async (...args) => {
  const r = rig()
  r.io.cwd = r.dir
  expect(await run(['drive', ...args], r.io)).toBe(2)
  expect(r.calls).toEqual([])
  expect(r.out()).toBe('')
})

test('drive refuses a remote launcher before reading files or transmitting its token', async () => {
  const r = rig()
  r.io.env.PITTER_CONNECTION = join(r.dir, 'remote.json')
  writeFileSync(r.io.env.PITTER_CONNECTION, JSON.stringify({ v: 1, url: 'https://remote.example', token: TOKEN }))
  writeFileSync(join(r.dir, 'current'), '1.0')
  expect(await run(['drive', 'upload', 'folder', 'missing'], r.io)).toBe(1)
  expect(r.err()).toContain('only on the Mac')
  expect(r.calls).toEqual([])
})

test('a missing upload does not expose the local path or contact the host', async () => {
  const r = rig()
  r.io.cwd = r.dir
  expect(await run(['drive', 'upload', 'folder', 'private.txt'], r.io)).toBe(1)
  expect(r.calls).toEqual([])
  expect(r.err()).not.toMatch(/private.txt|ENOENT/)
})

test.each(['move', 'download'])(
  'denied %s is not retried and leaves no local file or raw server error',
  async (action) => {
    const r = rig({ status: 403, reply: 'private refusal details' })
    r.io.cwd = r.dir
    expect(await run(['drive', action, 'item', 'target'], r.io)).toBe(1)
    expect(r.calls).toHaveLength(1)
    expect(r.out()).toBe('')
    expect(r.err()).toContain('folder grant')
    expect(r.err()).not.toContain('private refusal details')
    expect(readdirSync(r.dir)).toEqual(['cli.json'])
  },
)

test('a rejected replacement streams empty content once without publishing a success result', async () => {
  const r = rig()
  r.io.cwd = r.dir
  writeFileSync(join(r.dir, 'empty file'), '')
  const sent: Request[] = []
  r.io.fetch = async (url, init) => {
    sent.push(new Request(url, init))
    return new Response('private refusal details', { status: 403 })
  }
  expect(await run(['drive', 'replace', 'item', 'empty file'], r.io)).toBe(1)
  expect(sent).toHaveLength(1)
  expect(sent[0]!.redirect).toBe('error')
  expect(sent[0]!.headers.get('content-length')).toBe('0')
  expect(await sent[0]!.text()).toBe('')
  expect(r.out()).toBe('')
  expect(r.err()).not.toContain('private refusal details')
})

test.each(['empty response', 'broken stream'])('drive cleans up a partial download after a %s', async (failure) => {
  const r = rig()
  r.io.cwd = r.dir
  r.io.fetch = async () =>
    failure === 'empty response'
      ? new Response(null)
      : new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(Uint8Array.of(33, 22))
            },
            pull(controller) {
              controller.error(new Error('private upstream details'))
            },
          }),
        )
  expect(await run(['drive', 'download', 'doc', 'result'], r.io)).toBe(1)
  expect(readdirSync(r.dir)).toEqual(['cli.json'])
  expect(r.err()).not.toContain('private upstream details')
  expect(r.out()).toBe('')
})

test('a preexisting partial file belongs to another transfer and survives a collision', async () => {
  const r = rig({ reply: 'replacement' })
  r.io.cwd = r.dir
  const temp = join(r.dir, 'result.' + REQUEST + '.partial')
  writeFileSync(temp, 'existing')
  expect(await run(['drive', 'download', 'doc', 'result'], r.io)).toBe(1)
  expect(readFileSync(temp, 'utf8')).toBe('existing')
  expect(readdirSync(r.dir)).not.toContain('result')
})

test('a completed binary download is private and keeps no partial file', async () => {
  const r = rig()
  r.io.cwd = r.dir
  const data = Uint8Array.of(0, 255, 128, 33)
  r.io.fetch = async () => new Response(data)
  expect(await run(['drive', 'download', 'doc', 'result'], r.io)).toBe(0)
  expect(JSON.parse(r.out())).toEqual({ saved: true })
  expect(readdirSync(r.dir).sort()).toEqual(['cli.json', 'result'])
  const target = join(r.dir, 'result')
  expect(new Uint8Array(readFileSync(target))).toEqual(data)
  if (process.platform !== 'win32') expect(statSync(target).mode & 0o077).toBe(0)
})
