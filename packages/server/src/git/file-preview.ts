import { z } from 'zod'
import { randomBytes } from 'node:crypto'
import { FILE_CHUNK_BYTES } from '../orca/client.js'
import { FilePath, isOffice, mediaType, OFFICE_LIMIT } from '@pitter/protocol'
import { officeParts } from '@pitter/protocol/office-zip'
import type { Context, Hono } from 'hono'
import type { HostsService } from '../hosts/hosts-service.js'
import { byteRange } from '../shared/media.js'
import { toApiError } from '../shared/http.js'

type Target = { id: string; worktree: string; path: string }
type Grant = Target & { device: string | undefined; expires: number; size: number; closed: AbortController }
const base = '/api/v1/hosts/:id/files/preview'
const PreviewRequest = z.object({ path: FilePath, worktree: z.string().min(1).max(4096) })
const LeaseRequest = z.object({ token: z.string().regex(/^[0-9a-f]{48}$/), close: z.boolean().optional() })
const ttl = 5 * 60_000

export function mountFilePreviews(app: Hono, hosts: Pick<HostsService, 'gitFor'>, deviceOf?: (c: Context) => string) {
  let parsing = 0
  const grants = new Map<string, Grant>()
  function drop(token: string) {
    grants.get(token)?.closed.abort()
    grants.delete(token)
  }
  function lookup(token: string) {
    const grant = grants.get(token)
    if (grant && grant.expires > Date.now()) return grant
    drop(token)
  }
  app.post(base, async (c) => {
    const body = PreviewRequest.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.body(null, 400)
    const { path, worktree } = body.data
    const id = c.req.param('id')
    try {
      const h = hosts.gitFor(id)
      const got = await h.files.chunk(h.conn, worktree, { path, offset: 0, length: 1 }, c.req.raw.signal)
      if (!got || !Number.isSafeInteger(got.size) || got.size < 0) return c.body(null, 404)
      for (const key of grants.keys()) lookup(key)
      if (grants.size >= 512) return c.body(null, 429)
      const token = randomBytes(24).toString('hex')
      grants.set(token, {
        id,
        device: deviceOf?.(c),
        worktree,
        path,
        size: got.size,
        expires: Date.now() + ttl,
        closed: new AbortController(),
      })
      c.header('Cache-Control', 'no-store')
      return c.json({ token, size: got.size })
    } catch {
      return c.body(null, 404)
    }
  })
  app.post(base + '/lease', async (c) => {
    const body = LeaseRequest.safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.body(null, 400)
    const { token, close } = body.data
    const grant = lookup(token)
    if (!grant || grant.id !== c.req.param('id') || grant.device !== deviceOf?.(c)) return c.body(null, 404)
    if (close) drop(token)
    else grant.expires = Date.now() + ttl
    return c.body(null, 204)
  })
  // Mounted alongside authenticated routes. Only the opaque URL is outside /api.
  app.get('/file-preview/:token', async (c) => {
    const grant = lookup(c.req.param('token'))
    if (!grant) return c.body(null, 404)
    const download = c.req.query('download') === '1'
    if (!download && isOffice(grant.path)) {
      if (grant.size > OFFICE_LIMIT) return c.body(null, 413)
      if (parsing >= 2) return c.body(null, 429)
      parsing++
      try {
        return await officeResponse(c, hosts, grant)
      } finally {
        parsing--
      }
    }
    return fileBytes(c, hosts, grant, download, grant)
  })
  return (id: string) => {
    for (const [token, grant] of grants) if (grant.device === id) drop(token)
  }
}

function headers(path: string, download: boolean) {
  const filename = encodeURIComponent(path.split(/[\\/]/).at(-1)!.toWellFormed()).replace(
    /['()*]/g,
    (ch) => '%' + ch.charCodeAt(0).toString(16),
  )
  return {
    'content-type': mediaType(path),
    'cache-control': 'private, no-store',
    'content-security-policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'",
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'cross-origin-resource-policy': 'same-origin',
    ...(download ? { 'content-disposition': "attachment; filename*=UTF-8''" + filename } : {}),
  }
}

// Verify the same bounded snapshot we return. A Range must not bypass ZIP limits.
async function officeResponse(c: Context, hosts: Pick<HostsService, 'gitFor'>, grant: Grant) {
  const { size, path, id, worktree } = grant
  const signal = AbortSignal.any([grant.closed.signal, c.req.raw.signal])
  try {
    const h = hosts.gitFor(id)
    const bytes = new Uint8Array(size)
    for (let at = 0; at < size;) {
      signal.throwIfAborted()
      const got = await h.files.chunk(
        h.conn,
        worktree,
        { path, offset: at, length: Math.min(FILE_CHUNK_BYTES, size - at) },
        signal,
      )
      if (!got?.bytes.length || got.size !== size) return c.body(null, 409)
      bytes.set(got.bytes, at)
      at += got.bytes.length
    }
    if (/\.(?:xlsx|docx|pptx|hwpx)$/i.test(path)) await officeParts(bytes, signal)
    return new Response(bytes, { headers: { ...headers(path, false), 'content-length': String(size) } })
  } catch {
    return c.body(null, 422)
  }
}

export async function fileBytes(
  c: Context,
  hosts: Pick<HostsService, 'gitFor'>,
  { id, path, worktree }: Target,
  download: boolean,
  grant?: Grant,
) {
  const want = byteRange(c.req.header('range'))
  if (want === 'bad') return c.json({ code: 'bad_request', message: 'Range accepts only a single bytes range.' }, 400)
  const abort = new AbortController()
  const signal = AbortSignal.any([abort.signal, c.req.raw.signal, ...(grant ? [grant.closed.signal] : [])])
  try {
    const h = hosts.gitFor(id)
    const read = async (offset: number, length: number) => {
      signal.throwIfAborted()
      const got = await h.files.chunk(
        h.conn,
        worktree,
        { path, offset, length: Math.min(length, FILE_CHUNK_BYTES) },
        signal,
      )
      if (grant && got?.size !== grant.size) throw new Error('File changed')
      return got
    }
    const [offset, length] = initialRead(want)
    const first = await read(offset, length)
    if (!first) return c.json({ code: 'not_found', message: 'That file does not exist.' }, 404)
    const { size } = first
    const { start, end } = bounds(want, size)
    const common = { ...headers(path, download), 'accept-ranges': 'bytes' }
    if (want && (start >= size || end < start))
      return c.body(null, 416, { ...common, 'content-range': 'bytes */' + size })
    let at = start
    let next: Uint8Array | undefined = want?.last === undefined ? first.bytes : undefined
    const body =
      size === 0
        ? null
        : new ReadableStream<Uint8Array>({
            cancel() {
              abort.abort()
            },
            async pull(out) {
              signal.throwIfAborted()
              const got = next ?? (await read(at, end - at + 1))?.bytes
              next = undefined
              if (!got?.length) throw new Error('The file changed while being read.')
              const part = got.subarray(0, end - at + 1)
              out.enqueue(part)
              at += part.length
              if (at > end) out.close()
            },
          })
    return new Response(body, {
      status: want ? 206 : 200,
      headers: {
        ...common,
        'content-length': String(end - start + 1),
        ...(want ? { 'content-range': 'bytes ' + start + '-' + end + '/' + size } : {}),
      },
    })
  } catch (e) {
    if (grant) return c.body(null, 409)
    const { status, body } = toApiError(e)
    return c.json(body, status)
  }
}

type RangeRequest = Exclude<ReturnType<typeof byteRange>, 'bad'>
function initialRead(want: RangeRequest): [number, number] {
  if (want?.last !== undefined) return [0, 1]
  const offset = want?.start ?? 0
  return [offset, want?.end === undefined ? FILE_CHUNK_BYTES : want.end - offset + 1]
}
function bounds(want: RangeRequest, size: number) {
  const start = want?.last === undefined ? (want?.start ?? 0) : Math.max(0, size - want.last)
  const end = Math.min(want?.end ?? size - 1, size - 1)
  return { start, end }
}
