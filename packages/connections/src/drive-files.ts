import { driveFolder, type DriveItem, type DrivePage, type DriveQuery } from '@pitter/protocol'

const api = 'https://www.googleapis.com/drive/v3/'
const fields =
  'id,name,mimeType,modifiedTime,size,version,parents,trashed,shortcutDetails(targetId),capabilities(canAddChildren,canDownload,canEdit,canRename,canTrash,canUntrash)'
const native = 'application/vnd.google-apps.'
const exportsByType: Record<string, string> = {
  document: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  spreadsheet: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  presentation: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}
const escapeQuery = (s: string) => s.replaceAll('\\', '\\\\').replaceAll("'", "\\'")
export class DriveFailure extends Error {
  constructor(readonly status: number) {
    super('Drive request failed')
  }
}

/** Drive IDs come from validated requests or Google. Never send credentials to a returned file link. */
export class DriveFiles {
  constructor(
    private auth: { token(): Promise<string> },
    private request: typeof fetch = fetch,
  ) {}
  private async send(url: string, init: RequestInit = {}, signal?: AbortSignal) {
    const combined = signal ? AbortSignal.any([signal, AbortSignal.timeout(600_000)]) : AbortSignal.timeout(600_000)
    const token = await this.auth.token()
    combined.throwIfAborted()
    const response = await this.request(url, {
      ...init,
      signal: combined,
      redirect: 'error',
      headers: { ...init.headers, authorization: 'Bearer ' + token },
    })
    if (!response.ok) throw new DriveFailure(response.status)
    return response
  }
  private async file(id: string, params: Record<string, string> = {}, patch?: object, signal?: AbortSignal) {
    const url =
      api +
      'files/' +
      encodeURIComponent(id) +
      '?' +
      new URLSearchParams({ supportsAllDrives: 'true', fields, ...params })
    const res = await this.send(
      url,
      patch ? { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) } : {},
      signal,
    )
    return (await res.json()) as DriveItem
  }
  info(id: string) {
    return this.file(id)
  }
  async list(q: Extract<DriveQuery, { action: 'ls' }>): Promise<DrivePage> {
    const page = { pageSize: '100', ...(q.page ? { pageToken: q.page } : {}) }
    if (q.view === 'drives') {
      const res = await this.send(
        api + 'drives?' + new URLSearchParams({ ...page, fields: 'nextPageToken,drives(id,name)' }),
      )
      const { drives, nextPageToken } = (await res.json()) as {
        drives: { id: string; name: string }[]
        nextPageToken?: string
      }
      return { files: drives.map((d) => ({ ...d, mimeType: driveFolder })), nextPageToken }
    }
    const query = [q.view === 'trash' ? 'trashed = true' : 'trashed = false']
    if (q.view === 'shared') query.push('sharedWithMe')
    else if (q.view !== 'trash') query.push("'" + escapeQuery(q.id) + "' in parents")
    if (q.search) query.push("name contains '" + escapeQuery(q.search) + "'")
    const res = await this.send(
      api +
        'files?' +
        new URLSearchParams({
          ...page,
          q: query.join(' and '),
          fields: 'nextPageToken,files(' + fields + ')',
          orderBy: 'folder,name_natural',
          supportsAllDrives: 'true',
          includeItemsFromAllDrives: 'true',
        }),
    )
    return (await res.json()) as DrivePage
  }
  async mkdir(parent: string, name: string, signal?: AbortSignal) {
    const res = await this.send(
      api + 'files?' + new URLSearchParams({ supportsAllDrives: 'true', fields }),
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name, mimeType: driveFolder, parents: [parent] }),
      },
      signal,
    )
    return (await res.json()) as DriveItem
  }
  update(
    item: DriveItem,
    q: Extract<DriveQuery, { action: 'rename' | 'move' | 'trash' | 'restore' }>,
    signal?: AbortSignal,
  ) {
    if (q.action === 'move')
      return this.file(item.id, { addParents: q.to, removeParents: (item.parents ?? []).join(',') }, {}, signal)
    return this.file(item.id, {}, q.action === 'rename' ? { name: q.name } : { trashed: q.action === 'trash' }, signal)
  }
  async download(item: DriveItem, pdf: boolean, signal: AbortSignal) {
    const base = api + 'files/' + encodeURIComponent(item.id)
    const type = exportsByType[item.mimeType.slice(native.length)]
    if (item.mimeType.startsWith(native)) {
      if (!type) throw new DriveFailure(400)
      return this.send(
        base + '/export?' + new URLSearchParams({ mimeType: pdf ? 'application/pdf' : type }),
        {},
        signal,
      )
    }
    return this.send(base + '?alt=media&supportsAllDrives=true', {}, signal)
  }
  async upload(
    q: Extract<DriveQuery, { action: 'upload' | 'replace' }>,
    body: ReadableStream<Uint8Array> | null,
    signal: AbortSignal,
  ) {
    const create = q.action === 'upload'
    const url =
      'https://www.googleapis.com/upload/drive/v3/files' +
      (create ? '' : '/' + encodeURIComponent(q.id)) +
      '?' +
      new URLSearchParams({ uploadType: 'resumable', supportsAllDrives: 'true', fields })
    const start = await this.send(
      url,
      {
        method: create ? 'POST' : 'PATCH',
        headers: { 'content-type': 'application/json', 'x-upload-content-length': String(q.size) },
        body: JSON.stringify(create ? { name: q.name, parents: [q.id] } : {}),
      },
      signal,
    )
    const location = start.headers.get('location')
    if (!location || new URL(location).origin !== 'https://www.googleapis.com') throw new DriveFailure(502)
    const init: RequestInit & { duplex: string } = {
      method: 'PUT',
      duplex: 'half',
      headers: { 'content-type': 'application/octet-stream', 'content-length': String(q.size) },
      body: q.size ? body : null,
    }
    const item = (await (await this.send(location, init, signal)).json()) as DriveItem
    if (item.size !== String(q.size)) throw new DriveFailure(502)
    return item
  }
}
