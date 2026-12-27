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
