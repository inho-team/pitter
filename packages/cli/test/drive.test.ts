import { expect, test } from 'vitest'
import { run, USAGE } from '../src/run.js'
import { rig } from './helpers.js'
import { readFileSync, writeFileSync } from 'node:fs'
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
