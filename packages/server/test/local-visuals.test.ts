import { existsSync, linkSync, mkdtempSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hono } from 'hono'
import { expect, onTestFinished, test, vi } from 'vitest'
import { LocalSessions } from '../src/agents/local-session.js'
import { providerEnvironment, type ProviderTurn } from '../src/agents/local-provider.js'
import { mountVisualRoutes } from '../src/agents/visual-routes.js'
import { visualParts } from '../src/agents/local-visuals.js'
import { visualDocument } from '../src/agents/local-visual-html.js'
import { visualFolder, visualHtml } from '../src/agents/local-visual-files.js'
import { openStore } from '../src/storage/store.js'
import { written } from '../src/channels/bot-turn.js'
import { VISUAL_GUIDE } from '../src/channels/channel-context.js'

const line = '::pitter-visual{file="page.html" title="Chart"}'
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
function temporary() {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-visual-test-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('final answers publish only the declared page and retain it across restart, including in channels', async () => {
  const dir = temporary()
  const store = openStore(dir)
  const folders: string[] = []
  const run = async (t: ProviderTurn) => {
    const folder = providerEnvironment(t).PITTER_CHAT_SCRATCH_DIR!
    folders.push(folder)
    expect(statSync(folder).mode & 0o777).toBe(0o700)
    t.connected(t.sessionId)
    t.started('turn')
    writeFileSync(join(folder, 'plot.png'), Buffer.from(png, 'base64'))
    writeFileSync(
      join(folder, 'page.html'),
      '<style>p{color:red}</style><p onclick="bad()">Test</p><img src="plot.png"><script>bad()</script>',
    )
    writeFileSync(join(folder, 'other.html'), 'private')
    t.item({ id: 'response', kind: 'assistant', revision: 1, text: 'Start\n' + line + '\nEnd' })
  }
  const open = () =>
    new LocalSessions({ store, resolve: () => dir, providers: [{ id: 'fixture', available: async () => true, run }] })
  let sessions = open()
  onTestFinished(() => {
    sessions.dispose()
    store.close()
  })
  const create = {
    v: 1,
    type: 'agent.create',
    hostId: 'local',
    worktreeId: 'project',
    agent: 'fixture',
    text: 'Show me',
  } as const
  const id = await sessions.create({ ...create, reqId: 'first' })
  const other = await sessions.create({ ...create, reqId: 'other' })
  await vi.waitFor(() => expect(sessions.snapshot('local', other).working).toBe(false))
  expect(new Set(folders).size).toBe(2)
  expect(folders.some(existsSync)).toBe(false)
  const item = sessions.snapshot('local', id).items.find((i) => i.kind === 'assistant')!
  expect(item.parts).toMatchObject([{ kind: 'text' }, { kind: 'visual', title: 'Chart' }, { kind: 'text' }])
  expect(written(item.text!, id).parts).toEqual(item.parts)
  const part = item.parts![1]!
  if (part.kind !== 'visual') throw new Error()
  const file = part.file
  sessions.dispose()
  sessions = open()
  expect(sessions.list('local').find((row) => row.sessionId === id)?.lastMessage).toBe('Start\nEnd')
  const app = new Hono()
  mountVisualRoutes(app, { localSessions: sessions }, async () => ({ ok: false }))
  const response = await app.request('/api/v1/hosts/local/visual?session=' + id + '&file=' + file)
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(await response.json()).toEqual({
    ok: true,
    isolated: true,
    links: [],
    html: '<style>p{color:red}</style><p>Test</p><img src="data:image/png;base64,' + png + '">',
  })
  const page = await app.request('/api/v1/hosts/local/visual-page', {
    method: 'POST',
    body: JSON.stringify({ session: id, file, theme: { colorScheme: 'dark', tokens: {} } }),
  })
  expect(await page.json()).toMatchObject({
    ok: true,
    isolated: true,
    page: expect.stringContaining("script-src 'nonce-"),
  })
  expect(sessions.visual('local', other, file).ok).toBe(false)
  expect(sessions.visual('wrong', id, file).ok).toBe(false)
  expect(sessions.visual('local', id, 'other.html').ok).toBe(false)
  sessions.close({ v: 1, type: 'agent.close', hostId: 'local', sessionId: id })
  expect(sessions.visual('local', id, file).ok).toBe(false)
})

test('read-only providers can return a static table in the final automation answer', async () => {
  const dir = temporary()
  const store = openStore(dir)
  const sessions = new LocalSessions({
    store,
    resolve: () => dir,
    providers: [
      {
        id: 'fixture',
        available: async () => true,
        run: async (t) => {
          t.connected('one')
          t.started('turn')
          t.item({
            id: 'a',
            kind: 'assistant',
            revision: 1,
            text: '```pitter-visual\n<table><tr><td>5</td></tr></table>\n```',
          })
        },
      },
    ],
  })
  onTestFinished(() => {
    sessions.dispose()
    store.close()
  })
  const key = { hostId: 'host', sessionId: 'channel' }
  await sessions.ensureAutomation({ ...key, agent: 'fixture', worktreeId: 'p' })
  const request = { ...key, requestId: 'test' }
  await sessions.submitAutomation({ ...request, text: 'show' })
  const result = await sessions.waitAutomation({ ...request, timeoutMs: 500 })
  const part = written(result.text!, key.sessionId).parts?.[0]
  if (part?.kind !== 'visual') throw new Error('missing visual')
  expect(sessions.visual('host', 'channel', part.file)).toMatchObject({
    ok: true,
    html: '<table><tr><td>5</td></tr></table>',
  })
  expect(VISUAL_GUIDE).toContain('PITTER_CHAT_SCRATCH_DIR')
})

test('never resolves links, parent paths, oversized files, or a replaced directory', () => {
  const dir = temporary()
  const other = temporary()
  const folder = visualFolder(dir)
  const outside = join(other, 'secret.html')
  writeFileSync(outside, 'private')
  symlinkSync(outside, join(dir, 'sym.html'))
  linkSync(outside, join(dir, 'hard.html'))
  writeFileSync(join(dir, 'large.html'), Buffer.alloc(300000))
  for (const file of ['../secret.html', outside, 'sym.html', 'hard.html', 'large.html', '%2e%2e/secret.html', 'a.txt'])
    expect(() => visualHtml(folder, file)).toThrow()
  renameSync(dir, join(other, 'moved'))
  symlinkSync(other, dir)
  expect(() => visualHtml(folder, 'secret.html')).toThrow()
})

test('accepts only regular local raster images and strips active markup and network styles', () => {
  const dir = temporary()
  const root = visualFolder(dir)
  writeFileSync(join(dir, 'fake.jpg'), 'private')
  symlinkSync('fake.jpg', join(dir, 'alias.png'))
  for (const src of [
    'file:///tmp/a.png',
    'https://example.org/a.png',
    '//example.org/a.png',
    '../a.png',
    'fake.jpg',
    'alias.png',
    'a.svg',
    'data:image/png;base64,' + png,
  ])
    expect(() => visualDocument(root, '<img src="' + src + '">', 1024)).toThrow()
  const page = visualDocument(
    root,
    '<meta http-equiv="refresh"><div style="background:url(https://example.org)">Safe</div><iframe src="bad"></iframe>',
    1024,
  )
  expect(page.html).toBe('<div style="">Safe</div>')
})

test('code samples and unsafe names remain text and only eight pages are rendered', () => {
  expect(visualParts('```\n' + line + '\n```')).toBeUndefined()
  expect(visualParts(line.replace('page.html', '../a.html'))).toBeUndefined()
  expect(visualParts(Array(9).fill(line).join('\n'))?.[8]).toMatchObject({ over: true })
})
