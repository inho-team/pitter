import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { rig, REQUEST, TOKEN } from './helpers.js'

test.each([true, false])('imports a local archive without following redirects, complete=%s', async (complete) => {
  const r = rig()
  const data = '{"type":"pitter"}\n'
  r.io.cwd = r.dir
  writeFileSync(join(r.dir, 'my chats'), data)
  r.io.fetch = async (url, init) => {
    expect(String(url)).toMatch(/\/cli\/v1\/archive\/import$/)
    expect(init).toMatchObject({ method: 'POST', redirect: 'error' })
    const headers = new Headers(init?.headers)
    expect(headers.get('authorization')).toBe('Bearer ' + TOKEN)
    expect(headers.get('content-type')).toBe('application/x-ndjson')
    expect(await new Response(init?.body).text()).toBe(data)
    return Response.json({ complete })
  }
  expect(await run(['archive', 'import', 'my chats'], r.io)).toBe(complete ? 0 : 1)
  expect(JSON.parse(r.out())).toEqual({ complete })
})

test('lists and reads by source identity and only starts a new chat on explicit link', async () => {
  const r = rig({ reply: { ok: true } })
  const source = ['old-machine', 'old-session']
  expect(await run(['archive', 'list'], r.io)).toBe(0)
  expect(await run(['archive', 'read', ...source], r.io)).toBe(0)
  expect(await run(['archive', 'link', ...source, 'project', 'antigravity', 'new question'], r.io)).toBe(0)
  const ids = { hostId: source[0], sessionId: source[1] }
  expect(r.calls.map((c) => [c.method, new URL(c.url).pathname, c.body])).toEqual([
    ['GET', '/cli/v1/archive/list', undefined],
    ['POST', '/cli/v1/archive/read', ids],
    [
      'POST',
      '/cli/v1/archive/link',
      { ...ids, worktreeId: 'project', agent: 'antigravity', text: 'new question', requestId: REQUEST },
    ],
  ])
})

test('rejects unreadable and empty archives, missing arguments and remote access without sending', async () => {
  const r = rig()
  r.io.cwd = r.dir
  writeFileSync(join(r.dir, 'empty'), '')
  for (const args of [['import', 'missing'], ['import', 'empty'], ['read', 'host'], ['link'], ['other']]) {
    expect(await run(['archive', ...args], r.io)).not.toBe(0)
  }
  r.io.env.PITTER_CONNECTION = join(r.dir, 'remote')
  expect(await run(['archive', 'list'], r.io)).toBe(1)
  expect(r.calls).toHaveLength(0)
})

test('never retries an ambiguous link or prints a raw server error', async () => {
  const r = rig({ status: 500, reply: 'private detail' })
  expect(await run(['archive', 'link', 'a', 'b', 'w', 'codex', 'question'], r.io)).toBe(1)
  expect(r.calls).toHaveLength(1)
  expect(r.err()).not.toContain('private detail')
  expect(r.err()).toContain('check it before trying again')
})
