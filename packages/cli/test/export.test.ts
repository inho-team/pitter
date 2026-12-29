import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { rig, TOKEN } from './helpers.js'

const hash = (text: string) => createHash('sha256').update(text).digest('hex')
function archive(gaps = 0, checksum = hash('image')) {
  const source = { hostId: 'h', sessionId: 's' }
  const rows = [
    {
      type: 'pitter',
      version: 1,
      devices: [{ id: 'h', connected: true }],
      messages: [],
      sessions: [],
      rooms: [],
      tasks: [],
    },
    {
      type: 'projects',
      hostId: 'h',
      repos: [{ id: 'r', path: '/p' }],
      worktrees: [{ id: 'w', repoId: 'r', branch: 'main', path: '/p' }],
    },
    { type: 'chat', ...source, worktreeId: 'w', kind: 'chat', providerId: 'id' },
    { type: 'page', ...source, items: [{ id: 'i', kind: 'user', text: 'hello' }] },
    {
      type: 'attachment',
      ...source,
      itemId: 'i',
      index: 0,
      name: '../../file',
      data: Buffer.from('image').toString('base64'),
      sha256: checksum,
    },
    ...(gaps ? [{ type: 'gap', reason: 'offline' }] : []),
  ]
    .map((r) => JSON.stringify(r) + '\n')
    .join('')
  return (
    rows +
    JSON.stringify({ type: 'end', chats: 1, messages: 1, attachments: 1, gaps, complete: !gaps, sha256: hash(rows) }) +
    '\n'
  )
}
function setup(text: string) {
  const r = rig()
  r.io.cwd = r.dir
  r.io.fetch = async (url, init) => {
    expect(String(url)).toMatch(/\/cli\/v1\/export$/)
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer ' + TOKEN)
    return new Response(text, { headers: { 'content-type': 'application/x-ndjson' } })
  }
  return { ...r, file: join(r.dir, 'saved') }
}
test('writes a private archive once and checks it with no connection', async () => {
  const r = setup(archive())
  const save = () => run(['export', 'chats', 'saved'], r.io)
  expect(await save()).toBe(0)
  expect(readFileSync(r.file, 'utf8')).toBe(archive())
  if (process.platform !== 'win32') expect(statSync(r.file).mode & 0o777).toBe(0o600)
  expect(await save()).toBe(1)
  expect(readdirSync(r.dir).sort()).toEqual(['cli.json', 'saved'])
  const offline = rig({ noFile: true })
  expect(await run(['export', 'verify', r.file], offline.io)).toBe(0)
  expect(offline.calls).toHaveLength(0)
  for (const broken of [archive().replace('hello', 'changed'), archive(0, hash('other')), archive().slice(0, -10)]) {
    writeFileSync(r.file, broken)
    expect(await run(['export', 'verify', r.file], offline.io)).toBe(1)
  }
})
test('interruptions never publish a valid-looking file and a partial export stays partial', async () => {
  const r = setup(archive().slice(0, -30))
  expect(await run(['export', 'chats', 'saved'], r.io)).toBe(1)
  expect(existsSync(r.file)).toBe(false)
  expect(readdirSync(r.dir)).toEqual(['cli.json'])
  const partial = setup(archive(1))
  expect(await run(['export', 'chats', 'saved'], partial.io)).toBe(1)
  expect(await run(['export', 'verify', 'saved'], partial.io)).toBe(1)
  expect(partial.err()).toContain('Partial archive')
})
