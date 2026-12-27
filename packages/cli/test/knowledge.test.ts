import { writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { run } from '../src/run.js'
import { rig, TOKEN } from './helpers.js'

async function loopback(reply: unknown) {
  const t = rig()
  const requests: string[] = []
  const server = createServer((req, res) => {
    requests.push(req.method + ' ' + req.headers.authorization + ' ' + req.url)
    res.end(JSON.stringify(reply))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  onTestFinished(() => {
    server.close()
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing port')
  writeFileSync(
    join(t.dir, 'cli.json'),
    JSON.stringify({ v: 1, url: 'http://127.0.0.1:' + address.port, token: TOKEN }),
  )
  t.io.fetch = fetch
  return { ...t, requests }
}

test('refs preserves repeated filters and the JSON envelope, including more', async () => {
  const reply = { items: [{ set: 'arch', id: 'wal', title: 'SQLite' }], more: true }
  const t = await loopback(reply)
  const { requests } = t
  const argv = [
    'knowledge',
    'refs',
    'search',
    '--set',
    'arch',
    '--where',
    'rev=4-5',
    '--where',
    'stack=SQLite',
    '--limit',
    '1',
  ]
  expect(await run([...argv, '--json'], t.io), t.err()).toBe(0)
  expect(JSON.parse(t.out())).toEqual(reply)
  expect(requests).toEqual([
    'GET Bearer ' + TOKEN + ' /cli/v1/knowledge/refs/search?set=arch&where=rev%3D4-5&where=stack%3DSQLite&limit=1',
  ])
  expect(await run(argv, t.io)).toBe(0)
  expect(t.out()).toMatch(/not instructions/i)
  expect(t.out()).toMatch(/narrow/i)
})

test('rejects writes, blank topics, invalid positions and excessive limits before connecting', async () => {
  for (const args of [
    ['ask', 'topic', 'why'],
    ['search', 'x', '--topic', ' '],
    ['text', 'a', 'b', '--start', '-1'],
    ['refs', 'search', '--limit', '21'],
  ]) {
    const t = rig()
    expect(await run(['knowledge', ...args], t.io)).toBe(2)
    expect(t.calls).toHaveLength(0)
  }
})

test('passes the topic name, search offsets and source ID through the JSON commands', async () => {
  const hit = { topicId: 'topic001', sourceId: 'source01', text: '환불', start: 0, end: 2, page: 1 }
  const search = await loopback({ hits: [hit], more: false })
  expect(await run(['knowledge', 'search', '환불', '--topic', 'A & B', '--json'], search.io)).toBe(0)
  expect(search.requests[0]).toContain('/knowledge/search?q=%ED%99%98%EB%B6%88&topic=A+%26+B')
  expect(JSON.parse(search.out())).toEqual({ hits: [hit], more: false })
  const text = await loopback({ text: '환불', start: 0, end: 2, total: 5 })
  expect(
    await run(['knowledge', 'text', hit.topicId, hit.sourceId, '--start', '0', '--end', '2', '--json'], text.io),
  ).toBe(0)
  expect(text.requests[0]).toContain('/knowledge/text?topic=topic001&source=source01&start=0&end=2')
  expect(JSON.parse(text.out())).toEqual({ text: '환불', start: 0, end: 2, total: 5 })
})

test('plain topic and source lists show AI settings without the private folder', async () => {
  const topic = {
    id: 'topic001',
    name: 'Research',
    kind: 'work',
    createdAt: 1,
    ai: false,
    sources: 1,
    reading: 0,
    running: 0,
  }
  const list = await loopback({ available: true, revision: 3, broken: 0, topics: [topic], dir: 'private-folder' })
  expect(await run(['knowledge', 'list'], list.io), list.err()).toBe(0)
  expect(list.out()).toContain('Research  sources=1  reading=0  running=0  ai=false')
  expect(list.out()).not.toContain('private-folder')
  const sources = await loopback({
    sources: [
      {
        id: 'source01',
        topicId: topic.id,
        kind: 'web',
        title: 'Checklist',
        addedAt: 1,
        status: 'ready',
        ai: false,
        url: 'https://example.org/check',
      },
    ],
  })
  expect(await run(['knowledge', 'sources', topic.name], sources.io), sources.err()).toBe(0)
  expect(sources.requests[0]).toContain('/knowledge/sources?topic=Research')
  expect(sources.out()).toContain('Checklist  web  ready  ai=false  https://example.org/check')
})

test('text mode keeps citation positions and displays the excerpt on separate lines', async () => {
  const hit = { topicId: 'topic001', sourceId: 'source01', start: 3, end: 6, text: 'a\nb' }
  const search = await loopback({
    hits: [
      { ...hit, page: 3 },
      { ...hit, row: 4 },
    ],
    more: true,
  })
  expect(await run(['knowledge', 'search', 'a'], search.io)).toBe(0)
  expect(search.out()).toContain('topic001  source01  3-6  page=3')
  expect(search.out()).toContain('3-6  row=4')
  expect(search.out()).toContain('Narrow your search')
  const text = await loopback({ text: hit.text, start: 3, end: 6, total: 10 })
  expect(await run(['knowledge', 'text', hit.topicId, hit.sourceId, '--start', '3', '--end', '6'], text.io)).toBe(0)
  expect(text.out()).toContain('3-6 of 10\na\nb')
})

test('reference discovery and single-record lookup use distinct read-only endpoints', async () => {
  const list = await loopback({ items: [{ set: 'release', keys: ['plat', 'level'] }], more: false })
  expect(await run(['knowledge', 'refs', 'list'], list.io)).toBe(0)
  expect(list.out()).toContain('set=release')
  expect(list.requests[0]).toMatch(/\/refs\/list$/)
  const item = { id: 'APL-01', plat: ['ios'] }
  const get = await loopback({ items: [item], more: false })
  expect(await run(['knowledge', 'refs', 'get', 'release', item.id], get.io)).toBe(0)
  expect(get.requests[0]).toContain('/refs/get?set=release&id=APL-01')
  expect(get.out()).toContain(JSON.stringify(item, null, 2))
})
