import { run } from '../../cli/src/run.js'
import { startPitterServer } from '../src/index.js'
import { rig } from '../../cli/test/helpers.js'
import { writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onTestFinished, expect, test } from 'vitest'
import { archiveLines } from '../src/storage/chat-archive.js'
import { openStore } from '../src/storage/store.js'
import {
  importChats,
  ImportError,
  listImportedChats,
  readImportedChat,
  listImportedArchives,
} from '../src/storage/import-chats.js'

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-import-'))
  const store = openStore(dir)
  onTestFinished(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return store
}
const data = Buffer.from('fixture').toString('base64')
const hosts: Parameters<typeof archiveLines>[1] = {
  summaries: () => [{ id: 'one', state: 'connected' }],
  worktrees: async () => ({
    repos: [{ id: 'r', path: '/project', hidden: false }],
    worktrees: [{ id: 'w', repoId: 'r', path: '/project', branch: 'main' }],
    truncated: false,
  }),
  openAgents: async () => ({
    agents: [{ kind: 'chat', agent: 'agent', sessionId: 's', worktreeId: 'w' }],
    truncated: false,
  }),
}
const reader: Parameters<typeof archiveLines>[2] = {
  page: async (_host, _id, cursor) => ({
    items: [
      { id: cursor ? 'first' : 'last', kind: 'user', revision: 1, text: '답변', files: ['photo.png'], images: 1 },
    ],
    older: cursor ? undefined : { epoch: 'a', sequence: 1 },
    providerId: 'provider',
    incomplete: false,
  }),
  image: async () => data,
  terminal: async () => ({
    entries: [{ kind: 'message', role: 'user', text: 'hello', shortened: true }],
    limited: true,
  }),
}
async function archive(sources = hosts, read = reader) {
  const chunks = archiveLines(fixture(), sources, read, new AbortController().signal)
  let raw = ''
  for await (const chunk of chunks) raw += chunk
  return raw
}
function stream(raw: string) {
  const bytes = new TextEncoder().encode(raw)
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.subarray(i, i + 7))
      controller.close()
    },
  })
}
function sign(raw: string) {
  const split = raw.lastIndexOf('{"type":"end"')
  const content = raw.slice(0, split)
  const footer = JSON.parse(raw.slice(split))
  return content + JSON.stringify({ ...footer, sha256: createHash('sha256').update(content).digest('hex') }) + '\n'
}

test('round trips E06 by source and session with chronological pages, project and verified images', async () => {
  const store = fixture()
  const raw = await archive({ ...hosts, summaries: () => ['one', 'two'].map((id) => ({ id, state: 'connected' })) })
  const report = await importChats(store, stream(raw))
  expect(report).toMatchObject({ complete: true, chats: 2, messages: 4, attachments: 4, gaps: 0 })
  for (let i = 0; i < 2; i++) expect(await importChats(store, stream(raw))).toEqual(report)
  expect(listImportedArchives(store)).toHaveLength(1)
  expect(listImportedChats(store).map((c) => c.hostId)).toEqual(['one', 'two'])
  for (const host of ['one', 'two']) {
    const chat = readImportedChat(store, host, 's')
    expect(chat).toMatchObject({
      path: '/project',
      branch: 'main',
      providerId: 'provider',
      items: [{ id: 'first', text: '답변' }, { id: 'last' }],
    })
    expect(chat?.attachments.map((a) => [a.itemId, a.index, a.data])).toEqual([
      ['last', 0, data],
      ['first', 0, data],
    ])
  }
  expect(readImportedChat(store, 'missing', 's')).toBeUndefined()
  expect(store.listHosts()).toEqual([])
  expect(store.assistant.list()).toEqual([])
})

test('preserves partial transcripts, terminal records and explicit gaps on offline devices', async () => {
  const raw = await archive(
    {
      ...hosts,
      summaries: () => [...hosts.summaries(), { id: 'offline', state: 'down' }],
      openAgents: async (id) => ({
        agents: [
          ...(await hosts.openAgents(id)).agents,
          { kind: 'terminal', sessionId: 'term', worktreeId: 'w', agent: null },
        ],
        truncated: false,
      }),
    },
    { ...reader, image: async () => undefined },
  )
  const store = fixture()
  expect(await importChats(store, stream(raw))).toMatchObject({ complete: false, chats: 2, gaps: 5, attachments: 0 })
  expect(readImportedChat(store, 'one', 'term')?.items).toEqual([{ kind: 'message', role: 'user', text: 'hello' }])
  expect(readImportedChat(store, 'one', 's')?.items).toHaveLength(2)
  expect(listImportedArchives(store)[0]?.gaps.map((g) => g.reason)).toEqual([
    'attachment',
    'attachment',
    'provider',
    'truncated',
    'offline',
  ])
})

test('rejects corrupt, truncated and re-signed unsafe files before saving any records', async () => {
  const raw = await archive()
  const store = fixture()
  const altered = [
    ['"version":1', '"version":2'],
    ['"version":1', '"version":1,"token":"private"'],
    ['"repoId":"r"', '"repoId":"missing"'],
    ['"itemId":"last"', '"itemId":"missing"'],
    ['"/project"', '"/project/../private"'],
    ['"photo.png"', '"../photo.png"'],
    [data, 'YmFk'],
    ['"messages":2', '"messages":1'],
    ['"complete":true', '"complete":false'],
  ] as const
  for (const [before, after] of altered) {
    expect(raw).toContain(before)
    await expect(importChats(store, stream(sign(raw.replace(before, after))))).rejects.toBeInstanceOf(ImportError)
  }
  for (const input of [
    raw.slice(0, -1),
    raw.slice(0, raw.indexOf('{"type":"end"')),
    raw + '{}\n',
    raw.replace('답변', 'changed'),
  ]) {
    await expect(importChats(store, stream(input))).rejects.toBeInstanceOf(ImportError)
  }
  expect(listImportedChats(store)).toEqual([])
  expect(listImportedArchives(store)).toEqual([])
  await importChats(store, stream(raw))
  expect(listImportedChats(store)).toHaveLength(1)
})

test('rolls back earlier new chats on a changed duplicate and allows the unmodified retry', async () => {
  const store = fixture()
  const raw = await archive()
  await importChats(store, stream(raw))
  const more = await archive({ ...hosts, summaries: () => ['new', 'one'].map((id) => ({ id, state: 'connected' })) })
  await expect(importChats(store, stream(sign(more.replaceAll('답변', 'changed'))))).rejects.toBeInstanceOf(ImportError)
  expect(readImportedChat(store, 'new', 's')).toBeUndefined()
  expect(readImportedChat(store, 'one', 's')?.items[0]?.text).toBe('답변')
  expect(listImportedArchives(store)).toHaveLength(1)
  await importChats(store, stream(more))
  expect(listImportedChats(store)).toHaveLength(2)
})

test('requires a clean end of stream even after a valid footer and retries from scratch', async () => {
  const store = fixture()
  const bytes = Buffer.from(await archive())
  for (const length of [1, bytes.indexOf('{"type":"page"'), bytes.length]) {
    let started = false
    const interrupted = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (started) controller.error(new Error('private connection details'))
        else controller.enqueue(bytes.subarray(0, length))
        started = true
      },
    })
    await expect(importChats(store, interrupted)).rejects.toBeInstanceOf(ImportError)
    expect(listImportedArchives(store)).toEqual([])
    expect(listImportedChats(store)).toEqual([])
  }
  await importChats(store, stream(bytes.toString()))
  expect(listImportedChats(store)).toHaveLength(1)
})

test('keeps local records separate from active conversations and reports inaccessible sessions', async () => {
  const source = fixture()
  const target = fixture()
  source.setSetting('assistant.past', [{ hostId: 'old', worktreeId: 'w', sessionId: 'unavailable' }])
  const chunks = archiveLines(source, { ...hosts, summaries: () => [] }, reader, new AbortController().signal)
  let raw = ''
  for await (const chunk of chunks) raw += chunk
  const report = await importChats(target, stream(raw))
  expect(report).toMatchObject({ chats: 0, gaps: 1, complete: false })
  expect(listImportedArchives(target)[0]).toMatchObject({
    local: { bindings: [{ hostId: 'old', sessionId: 'unavailable' }] },
    gaps: [{ reason: 'unregistered', hostId: 'old', sessionId: 'unavailable' }],
  })
  expect(target.getSetting('assistant.past', [])).toEqual([])
  await expect(
    importChats(target, stream(sign(raw.replace('"bindings":[', '"bindings":[{"hostId":"one"},')))),
  ).rejects.toBeInstanceOf(ImportError)
})

test('only the local CLI can import, list and read chats after restarting', async () => {
  const { dir, io } = rig()
  const dataDir = join(dir, 'user')
  const boot = () =>
    startPitterServer({
      dataDir,
      sessionToken: 'screen',
      port: 0,
      externalPort: 0,
      cloudflarePort: 0,
      cliPort: 0,
      tailscale: null,
      orcaEnabled: false,
      log: () => {},
    })
  let instance = await boot()
  onTestFinished(() => instance.close())
  io.env.PITTER_USER_DATA = dataDir
  io.fetch = fetch
  io.cwd = dir
  const output: string[] = []
  io.out = (s) => output.push(s)
  io.err = (s) => output.push(s)
  writeFileSync(join(dir, 'saved.ndjson'), await archive())
  expect(
    (await fetch(instance.url + '/cli/v1/archive/list', { headers: { authorization: 'Bearer screen' } })).status,
  ).toBe(401)
  for (let i = 0; i < 2; i++) {
    expect(await run(['archive', 'import', 'saved.ndjson'], io), output.join('')).toBe(0)
    await instance.close()
    instance = await boot()
  }
  expect(await run(['archive', 'list'], io)).toBe(0)
  expect(JSON.parse(output.at(-1)!).chats).toHaveLength(1)
  expect(await run(['archive', 'read', 'one', 's'], io)).toBe(0)
  expect(JSON.parse(output.at(-1)!)).toMatchObject({ items: [{ id: 'first' }, { id: 'last' }], linked: [] })
  expect(await run(['archive', 'link', 'one', 's', 'w', 'codex', 'hello'], io)).toBe(1)
}, 30000)
