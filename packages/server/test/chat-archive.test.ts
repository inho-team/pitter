import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, expect, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { emptyChannels } from '@pitter/protocol'
import { archiveLines } from '../src/storage/chat-archive.js'
import { agent, down, rig } from './cli-fixture.js'

const image = Buffer.from('image').toString('base64')
const reader: Parameters<typeof archiveLines>[2] = {
  page: async (_host, id, cursor) => ({
    items: [{ kind: 'user', id: cursor ? 'first' : 'last', revision: 1, text: id, files: ['same.png'], images: 1 }],
    providerId: 'p-' + id,
    incomplete: false,
    older: cursor ? undefined : { epoch: 'a', sequence: 2 },
  }),
  image: async () => image,
  terminal: async () => {
    throw Error('unexpected terminal read')
  },
}
async function read(f: Awaited<ReturnType<typeof rig>>, r = reader) {
  const chunks: string[] = []
  for await (const line of archiveLines(f.store, f.hosts, r, new AbortController().signal)) chunks.push(line)
  const lines = chunks.join('').split(/(?<=\n)/)
  const footer = JSON.parse(lines.pop()!)
  expect(footer.sha256).toBe(createHash('sha256').update(lines.join('')).digest('hex'))
  return { footer, lines: lines.map((line) => JSON.parse(line)), raw: lines.join('') }
}

test('preserves source IDs across duplicate names and reports offline devices, without copying connection data', async () => {
  const f = await rig([
    { name: 'same', agents: [agent(), agent()] },
    { name: 'same', state: down },
  ])
  const local = emptyChannels()
  local.messages.push({
    id: 'msg',
    author: null,
    name: 'name',
    text: 'hello',
    roomId: 'room',
    threadId: 'thread',
    targets: [],
    at: 1,
  })
  f.store.setSetting('pitter.channels.v1', local)
  f.store.setSetting('pairing', 'must-not-export')
  const { footer, lines, raw } = await read(f)
  expect(footer).toMatchObject({ complete: false, chats: 1, messages: 3, gaps: 1, attachments: 2 })
  expect(lines).toContainEqual({ type: 'gap', reason: 'offline', hostId: f.ids[1] })
  expect(lines).toContainEqual(expect.objectContaining({ type: 'chat', hostId: f.ids[0], providerId: 'p-s1' }))
  expect(lines.filter((r) => r.type === 'page').map((r) => r.items[0].id)).toEqual(['last', 'first'])
  expect(raw).not.toMatch(/must-not-export|secret-address|secret answer/)
  expect(f.store.getSetting('pitter.channels.v1', null)).toEqual(local)
})

test('preserves readable pages and marks every unavailable file and failed page', async () => {
  const f = await rig([{ name: 'one', agents: [agent()] }])
  const partial = await read(f, {
    ...reader,
    image: async () => undefined,
    page: async (h, id, cursor) => {
      if (cursor) throw Error('private endpoint')
      return reader.page(h, id)
    },
  })
  expect(partial.footer).toMatchObject({ complete: false, gaps: 2, messages: 1 })
  expect(partial.raw).not.toContain('private endpoint')
  const retry = await read(f)
  expect(retry.footer).toMatchObject({ complete: true, gaps: 0, attachments: 2 })
  expect(retry.lines.filter((r) => r.type === 'attachment').map((r) => r.itemId)).toEqual(['last', 'first'])
  expect((await read(f)).footer).toEqual(retry.footer)
})
test('stops on a repeated cursor and never finalizes after interruption', async () => {
  const f = await rig([{ name: 'one', agents: [agent()] }])
  const stuck = await read(f, { ...reader, page: (h, id) => reader.page(h, id) })
  expect(stuck.footer.complete).toBe(false)
  expect(stuck.raw).toContain('cursor')
  const stop = new AbortController()
  const lines = archiveLines(f.store, f.hosts, reader, stop.signal)
  await lines.next()
  stop.abort()
  await expect(lines.next()).rejects.toThrow()
})
test('reads a fixed 100-chat fixture without writing to a source', async () => {
  const f = await rig([
    { name: 'fixture', agents: Array.from({ length: 100 }, (_, i) => agent({ sessionId: 's' + i })) },
  ])
  const page = vi.fn(reader.page)
  const result = await read(f, { ...reader, page })
  expect(page).toHaveBeenCalledTimes(200)
  expect(result.footer).toMatchObject({ complete: true, chats: 100, messages: 200, attachments: 200 })
})

test.runIf(process.env.PITTER_EXPORT_BENCH === '1')(
  '100 chats within twice the cost of the same source reads',
  async () => {
    const agents = Array.from({ length: 100 }, (_, i) => agent({ sessionId: 's' + i }))
    const f = await rig([{ name: 'fixture', agents }])
    const host = f.ids[0]!
    const path = join(f.dir, 'attachment')
    await writeFile(path, Buffer.alloc(1024, 17))
    for (const id of ['first', 'last']) {
      const page = await reader.page(host, 's', id === 'last' ? undefined : { epoch: 'a', sequence: 2 })
      await writeFile(join(f.dir, id), JSON.stringify(page))
    }
    const disk: typeof reader = {
      ...reader,
      page: async (_host, id, cursor) => {
        const page = JSON.parse(await readFile(join(f.dir, cursor ? 'first' : 'last'), 'utf8'))
        return { ...page, providerId: 'p-' + id }
      },
      image: async () => (await readFile(path)).toString('base64'),
    }
    async function baseline() {
      for (const chat of agents) {
        let cursor
        do {
          const page = await disk.page(host, chat.sessionId!, cursor)
          await disk.image(host, chat.worktreeId, page.items[0]!, 0)
          cursor = page.older
        } while (cursor)
      }
    }
    async function save() {
      const lines = archiveLines(f.store, f.hosts, disk, new AbortController().signal)
      await writeFile(join(f.dir, 'archive'), lines, { mode: 0o600 })
    }
    async function timed(run: () => Promise<void>) {
      const start = performance.now()
      await run()
      return performance.now() - start
    }
    await baseline()
    await save()
    const reads: number[] = []
    const writes: number[] = []
    for (let i = 0; i < 5; i++) {
      reads.push(await timed(baseline))
      writes.push(await timed(save))
    }
    const end = JSON.parse((await readFile(join(f.dir, 'archive'), 'utf8')).trim().split('\n').at(-1)!)
    expect(end).toMatchObject({ complete: true, chats: 100, messages: 200, attachments: 200 })
    const median = (times: number[]) => times.sort((a, b) => a - b)[2]!
    console.info('100 chats (ms)', { source: median(reads), archive: median(writes), reads, writes })
    expect(median(writes)).toBeLessThanOrEqual(2 * median(reads))
  },
)

test('includes saved assistant conversations without exporting private profile metadata', async () => {
  const f = await rig([{ name: 'fixture' }])
  f.store.setSetting('assistant.past', [
    { hostId: f.ids[0], worktreeId: 'r1::/p/krill', sessionId: 'closed', profileHash: 'omit-profile' },
  ])
  const result = await read(f)
  expect(result.footer).toMatchObject({ complete: true, chats: 1 })
  expect(result.raw).toContain('p-closed')
  expect(result.raw).not.toContain('omit-profile')
})
