import { DriveFiles, DriveFailure } from '@pitter/connections/drive'
import { DriveQuery, driveFolder, type DrivePage, type DriveItem } from '@pitter/protocol'
import type { Context } from 'hono'
import { savedOr } from '../storage/settings.js'
import type { Store } from '../storage/store.js'
import { driveTarget } from './drive-access.js'

export type DriveLogin = {
  status(): { connected: boolean; temporary?: boolean }
  connect(): Promise<void>
  disconnect(): Promise<void>
  token?: () => Promise<string>
  confirm?: (
    action: 'move' | 'trash' | 'replace' | 'upload' | 'mkdir',
    name: string,
    folder: string,
  ) => Promise<boolean>
}
type Mode = 'read' | 'upload'
type Actor = 'phone' | 'desktop' | 'agent'
const deny = (): never => {
  throw new DriveFailure(403)
}
const grantKey = 'driveAgentFolders'
export class DriveService {
  private readonly files: DriveFiles
  private active = new AbortController()
  private agentAccess = new AbortController()
  constructor(
    readonly login: DriveLogin,
    private store: Pick<Store, 'getSetting' | 'setSetting'>,
    request?: typeof fetch,
  ) {
    this.files = new DriveFiles({ token: () => login.token?.() ?? deny() }, request)
  }
  private grants() {
    // A folder whose permission is not known is not shared.
    const saved = savedOr<unknown>(this.store, grantKey, [], [])
    return new Map(
      (Array.isArray(saved) ? saved : []).filter(
        (row): row is [string, Mode] => Array.isArray(row) && (row[1] === 'read' || row[1] === 'upload'),
      ),
    )
  }
  async disconnect() {
    this.active.abort()
    this.active = new AbortController()
    this.store.setSetting(grantKey, [])
    await this.login.disconnect()
  }
  private async resolve(id: string, action: Mode) {
    const folders = this.grants()
    let target: DriveItem | undefined
    const resolved = await driveTarget({ folders, enabled: folders.size > 0, local: true }, id, action, async (key) => {
      const item = await this.files.info(key)
      if (item.trashed || item.id !== key || (item.parents?.length ?? 0) > 1) return
      if (item.shortcutDetails) return { kind: 'shortcut', target: item.shortcutDetails.targetId }
      target ??= item
      return { kind: item.mimeType === driveFolder ? 'folder' : 'file', parent: item.parents?.[0] }
    })
    if (!target || resolved !== target.id || !target.version) return deny()
    return target
  }
  private async unchanged(item: DriveItem) {
    const current = await this.files.info(item.id)
    if (current.id !== item.id || current.version !== item.version || current.trashed) deny()
  }
  private async authorize(q: Exclude<DriveQuery, { action: 'roots' }>) {
    if (q.action === 'grant' || q.action === 'restore' || q.action === 'rename') return deny()
    if (q.action === 'ls' && q.view && q.view !== 'folder') return deny()
    const creates = q.action === 'upload' || q.action === 'mkdir'
    const item = await this.resolve(q.id, creates ? 'upload' : 'read')
    if (q.action === 'ls' || q.action === 'download' || q.action === 'info') {
      await this.unchanged(item)
      return { query: { ...q, id: item.id }, item }
    }
    return { query: await this.approvedChange(q, item), item }
  }
  private async approvedChange(
    q: Extract<DriveQuery, { action: 'move' | 'trash' | 'replace' | 'mkdir' | 'upload' }>,
    item: DriveItem,
  ) {
    const { id } = item
    const creates = q.action === 'upload' || q.action === 'mkdir'
    const parent = creates ? id : item.parents?.[0]
    if (!parent || (!creates && this.grants().has(id))) return deny()
    const source = await this.resolve(parent, 'upload')
    const folder = q.action === 'move' ? await this.resolve(q.to, 'upload') : source
    const name = creates ? q.name : item.name
    if (source.id !== parent || !(await this.login.confirm?.(q.action, name, folder.name))) return deny()
    if ((await this.resolve(parent, 'upload')).id !== parent) return deny()
    if (folder.id !== parent && (await this.resolve(folder.id, 'upload')).id !== folder.id) return deny()
    if (folder.id !== id) await this.unchanged(folder)
    await this.unchanged(item)
    return q.action === 'move' ? { ...q, id, to: folder.id } : { ...q, id }
  }
  private async query(q: DriveQuery, actor: Actor, signal: AbortSignal, authorized?: DriveItem): Promise<DrivePage> {
    if (q.action === 'roots') {
      if (actor === 'phone') return deny()
      return { files: await Promise.all([...this.grants().keys()].map((id) => this.files.info(id))) }
    }
    if (q.action === 'ls') {
      const page = await this.files.list(q)
      if (actor === 'agent') {
        page.files = page.files.filter(
          (f) => f.parents?.length === 1 && f.parents[0] === q.id && !f.trashed && !f.shortcutDetails,
        )
      }
      if (actor === 'desktop') page.mode = this.grants().get(q.id)
      return page
    }
    if (q.action === 'mkdir') return { files: [await this.files.mkdir(q.id, q.name, signal)] }
    const item = authorized ?? (await this.files.info(q.id))
    signal.throwIfAborted()
    if (q.action === 'grant') {
      if (actor !== 'desktop' || item.mimeType !== driveFolder || item.trashed) return deny()
      const folders = this.grants()
      if (q.mode === 'off') folders.delete(item.id)
      else folders.set(item.id, q.mode)
      this.store.setSetting(grantKey, [...folders])
      this.agentAccess.abort(new DriveFailure(403))
      this.agentAccess = new AbortController()
      return { files: [item], mode: folders.get(item.id) }
    }
    if (q.action === 'info') return { files: [item] }
    if (q.action === 'download' || q.action === 'upload' || q.action === 'replace') return deny()
    return { files: [await this.files.update(item, q, signal)] }
  }
  async handle(c: Context, actor: Actor) {
    const signals = [this.active.signal, c.req.raw.signal]
    if (actor === 'agent') signals.push(this.agentAccess.signal)
    const signal = AbortSignal.any(signals)
    const encoded = c.req.header('x-pitter-drive')
    let raw: unknown
    try {
      raw = encoded === undefined ? await c.req.json() : JSON.parse(decodeURIComponent(encoded))
    } catch (error) {
      if (error instanceof URIError || error instanceof SyntaxError) throw new DriveFailure(400)
      throw error
    }
    const parsed = DriveQuery.safeParse(raw)
    if (!parsed.success) throw new DriveFailure(400)
    const approved = actor === 'agent' && parsed.data.action !== 'roots' ? await this.authorize(parsed.data) : undefined
    const q = approved?.query ?? parsed.data
    const authorized = approved?.item
    signal.throwIfAborted()
    if (q.action === 'download') {
      const item = authorized ?? (await this.files.info(q.id))
      const res = await this.files.download(item, !!q.pdf, signal)
      return new Response(res.body, {
        headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' },
      })
    }
    if (q.action === 'upload' || q.action === 'replace') {
      if (!encoded || Number(c.req.header('content-length')) !== q.size) throw new DriveFailure(400)
      const file = await this.files.upload(q, c.req.raw.body, signal)
      return c.json({ files: [file] })
    }
    const result = await this.query(q, actor, signal, authorized)
    signal.throwIfAborted()
    return c.json(result)
  }
}
