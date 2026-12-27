import { createHash } from 'node:crypto'
import { KnowledgeSource, KnowledgeTopic } from '@pitter/protocol'
import type { Replica } from '../storage/replica.js'
import { visible } from '../storage/replica-state.js'
import type { KnowledgeFolder } from './folder.js'

const digest = (text: string) => createHash('sha256').update(text).digest('hex')
const chunkSize = 120_000

// Original files and AI permissions stay local. A remote deletion removes the item
// from the live index but never recursively removes a user's folder on another PC.
export class KnowledgeMirror {
  constructor(
    private sync: Replica,
    private folder: KnowledgeFolder,
  ) {}
  async reconcile() {
    if (!this.sync.identity()) return
    await this.reconcileTopics()
    await this.exportSources()
    await this.importSources()
  }
  private async reconcileTopics() {
    const topics = new Map(this.folder.topics().map((t) => [t.id, t]))
    for (const t of topics.values()) {
      if (!this.sync.read('topics', t.id)) this.sync.publish('topics', t.id, t)
    }
    for (const doc of this.sync.documents('topics')) {
      if (doc.deleted) {
        this.folder.hideShared(doc.id)
        continue
      }
      const t = KnowledgeTopic.parse({ ...visible(doc), id: doc.id, ai: false })
      const current = topics.get(t.id)
      if (current?.name === t.name) continue
      // Only use an accepted single folder name on both platforms.
      if (/[<>"|?*]|^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i.test(t.name)) continue
      const name = this.folder
        .topics()
        .some((other) => other.id !== t.id && other.name.toLowerCase() === t.name.toLowerCase())
        ? t.name.slice(0, 45) + ' (' + t.id + ')'
        : t.name
      if (current) {
        if (current.name !== name) await this.folder.updateTopic(t.id, { name })
      } else await this.folder.createTopic({ ...t, name }, t)
    }
  }
  private async exportSources() {
    for (const source of this.folder.sources()) {
      if (source.status !== 'ready' || this.sync.read('sources', source.id)) continue
      const text = await this.folder.text(source.id)
      if (!text || text.length > 50_000_000 || !this.folder.sources().some((s) => s.id === source.id)) continue
      const parts = Math.ceil(text.length / chunkSize)
      for (let i = 0; i < parts; i++) {
        this.sync.publish('chunks', source.id + ':' + i, { text: text.slice(i * chunkSize, (i + 1) * chunkSize) })
      }
      this.sync.publish('sources', source.id, { ...source, parts, digest: digest(text) })
    }
  }
  private async importSources() {
    const sources = new Set(this.folder.sources().map((s) => s.id))
    for (const doc of this.sync.documents('sources')) {
      if (doc.deleted) {
        this.folder.hideShared(undefined, doc.id)
        continue
      }
      if (sources.has(doc.id)) continue
      const data = visible(doc)
      const source = KnowledgeSource.parse({ ...data, id: doc.id, ai: false, status: 'ready' })
      if (!this.folder.topics().some((t) => t.id === source.topicId)) continue
      const parts: string[] = []
      for (let i = 0; i < Number(data.parts); i++) {
        const chunk = this.sync.read('chunks', doc.id + ':' + i)
        if (!chunk || chunk.deleted) break
        parts.push(String(visible(chunk).text))
      }
      if (parts.length !== data.parts) continue
      const text = parts.join('')
      if (digest(text) === data.digest) await this.folder.importText(source, text)
    }
  }
  remove(id: string) {
    const doc = this.sync.read('sources', id)
    if (!doc || doc.deleted) return
    const n = Number(visible(doc).parts)
    this.sync.publish('sources', id)
    for (let i = 0; i < n; i++) this.sync.publish('chunks', id + ':' + i)
  }
}
