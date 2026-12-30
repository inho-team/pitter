import { isPublic } from '../shared/public-address.js'
// Fetches web pages. Does not connect to addresses pointing to this computer or the internal network.
// A name is resolved only once per connection, and it connects to exactly the address that was checked. A DNS change after the check does not send it elsewhere.
import dns from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import { isIP, type LookupFunction } from 'node:net'
import { pipeline } from 'node:stream/promises'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'
import type { KnowledgeReason } from '@pitter/protocol'

/** Size limit both before and after decompression. */
export const PAGE_MAX = 10 * 1024 * 1024
const HOPS_MAX = 5

export type Page = { url: string; kind: 'web' | 'pdf' | 'text'; charset?: string; bytes: Buffer }

export class FetchError extends Error {
  constructor(
    readonly reason: KnowledgeReason,
    message: string,
  ) {
    super(message)
  }
}

type Address = { address: string; family: number }
export type FetchOptions = {
  signal?: AbortSignal
  /** Total time limit (ms). */
  ms?: number
  /** The following change only in tests. */
  resolve?: (host: string) => Promise<Address[]>
  allow?: (address: string) => boolean
  anyPort?: boolean
}

export { isPublic } from '../shared/public-address.js'
const blocked = () =>
  new FetchError('blocked', 'Addresses pointing to this computer or the internal network are not fetched.')

export async function fetchPage(start: string, options: FetchOptions = {}): Promise<Page> {
  const result = await fetchResource(start, options, (header) => pageType(header), PAGE_MAX)
  return { ...result.type, url: result.url, bytes: result.bytes }
}

export async function fetchResource<T>(
  start: string,
  options: FetchOptions,
  accept: (header: string) => T | undefined,
  limit: number,
) {
  const timeout = AbortSignal.timeout(options.ms ?? 20_000)
  const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout
  try {
    let url = target(start, undefined, options)
    for (let hop = 0; hop <= HOPS_MAX; hop++) {
      const res = await request(url, signal, options)
      const { statusCode: status = 0, headers } = res
      if ([301, 302, 303, 307, 308].includes(status) && headers.location) {
        res.destroy()
        url = target(headers.location, url, options)
        continue
      }
      if (status !== 200) {
        res.destroy()
        throw new FetchError('network', `The web server answered ${status}.`)
      }
      const type = accept(headers['content-type'] ?? '')
      if (!type) {
        res.destroy()
        throw new FetchError('broken', 'It is not text or a PDF.')
      }
      return { type, url: url.href, bytes: await body(res, signal, limit) }
    }
    throw new FetchError('network', 'The address keeps redirecting elsewhere.')
  } catch (e) {
    if (e instanceof FetchError) throw e
    if (timeout.aborted) throw new FetchError('timeout', 'Fetching the web page timed out.')
    options.signal?.throwIfAborted()
    throw new FetchError('network', 'Could not fetch the web page.')
  }
}

/** Whether the address may be connected to. Names are checked again when resolved. */
function target(href: string, from: URL | undefined, { allow = isPublic, anyPort }: FetchOptions): URL {
  if (!URL.canParse(href, from)) throw new FetchError('network', 'The address is not valid.')
  const url = new URL(href, from)
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw blocked()
  if (!anyPort && !['', '80', '443'].includes(url.port)) throw blocked()
  // An address written in numbers skips name resolution, so check it here.
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (isIP(host) && !allow(host)) throw blocked()
  return url
}

function request(url: URL, signal: AbortSignal, options: FetchOptions): Promise<http.IncomingMessage> {
  const { allow = isPublic, resolve = (host: string) => dns.lookup(host, { all: true }) } = options
  const lookup: LookupFunction = (host, { all }, done) => {
    resolve(host).then(
      (found) => {
        // If even one is not a public address, do not connect.
        if (!found.length || found.some((a) => !allow(a.address))) done(blocked(), '')
        else if (all) done(null, found)
        else done(null, found[0]!.address, found[0]!.family)
      },
      (e: Error) => done(e, ''),
    )
  }
  const { get } = url.protocol === 'https:' ? https : http
  return new Promise((done, fail) => {
    const headers = {
      'user-agent': 'Mozilla/5.0',
      accept: 'text/html,*/*;q=0.8',
      'accept-encoding': 'gzip, deflate, br',
    }
    // Reusing a connection would skip the check.
    get(url, { agent: false, lookup, signal, headers }, done).on('error', fail)
  })
}

function pageType(header = ''): Pick<Page, 'kind' | 'charset'> | undefined {
  const [type = ''] = header.split(';')
  const kinds = {
    'text/html': 'web',
    'application/xhtml+xml': 'web',
    'application/pdf': 'pdf',
    'text/plain': 'text',
    'text/markdown': 'text',
  } as const
  const kind = kinds[type.trim().toLowerCase() as keyof typeof kinds]
  const charset = /;\s*charset\s*=\s*"?([\w-]+)/i.exec(header)?.[1]
  return kind && { kind, ...(charset ? { charset } : {}) }
}

async function body(res: http.IncomingMessage, signal: AbortSignal, limit: number): Promise<Buffer> {
  const unzip = {
    gzip: createGunzip,
    'x-gzip': createGunzip,
    deflate: createInflate,
    br: createBrotliDecompress,
  }[(res.headers['content-encoding'] ?? '').trim().toLowerCase()]
  const chunks: Buffer[] = []
  const bounded = (source: AsyncIterable<Buffer>) => limited(source, limit)
  const collect = async (source: AsyncIterable<Buffer>) => {
    for await (const chunk of bounded(source)) chunks.push(chunk)
  }
  if (unzip) await pipeline(res, bounded, unzip(), collect, { signal })
  else await pipeline(res, collect, { signal })
  return Buffer.concat(chunks)
}

async function* limited(source: AsyncIterable<Buffer>, limit: number): AsyncGenerator<Buffer> {
  let size = 0
  for await (const chunk of source) {
    size += chunk.length
    if (size > limit) throw new FetchError('too_big', 'The web page is too large.')
    yield chunk
  }
}
