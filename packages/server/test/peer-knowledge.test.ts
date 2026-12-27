import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, onTestFinished, test } from 'vitest'
import { KnowledgeFolder } from '../src/knowledge/folder.js'
import { KnowledgeMirror } from '../src/knowledge/mirror.js'
import { tempStore } from './temp-store.js'

function create() {
  const store = tempStore()
  const dir = mkdtempSync(join(tmpdir(), 'pitter-peer-k-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const folder = new KnowledgeFolder(dir)
  const mirror = new KnowledgeMirror(store.replica, folder)
  store.replica.enable()
  return { folder, mirror, sync: store.replica }
}
test('shared knowledge reassembles only complete text, keeps AI disabled and does not copy originals', async () => {
  const a = create(),
    b = create()
  const t = await a.folder.createTopic({ name: '공유한 자료', kind: 'dev' })
  const { source } = await a.folder.add({
    topicId: t.id,
    title: 'Guide',
    kind: 'text',
    original: { bytes: Buffer.from('PRIVATE BINARY'), ext: 'txt' },
  })
  const text = 'a'.repeat(119999) + '🌱'.repeat(60003)
  await a.folder.finish(source.id, { text })
  await a.mirror.reconcile()
  const { items } = a.sync.page(0)
  expect(JSON.stringify(items)).not.toContain('PRIVATE BINARY')
  const partial = items.filter((x) => x.kind !== 'chunks')
  b.sync.apply(partial)
  await b.mirror.reconcile()
  expect(b.folder.topics()).toEqual([{ ...t, ai: false }])
  expect(b.folder.sources()).toEqual([])
  b.sync.apply(items)
  await b.mirror.reconcile()
  expect(await b.folder.text(source.id)).toBe(text)
  expect(b.folder.source(source.id).ai).toBe(false)
  expect(b.folder.source(source.id).original).toBeUndefined()
  await a.folder.remove(source.id)
  a.mirror.remove(source.id)
  b.sync.apply(a.sync.page(0).items)
  await b.mirror.reconcile()
  expect(b.folder.sources()).toEqual([])
  await b.folder.load()
  await b.mirror.reconcile()
  expect(b.folder.sources()).toEqual([])
})
