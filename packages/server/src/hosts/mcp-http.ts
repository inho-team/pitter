import * as https from 'node:https'
import * as http from 'node:http'
import { lookup } from 'node:dns/promises'
import { isIP, type LookupFunction } from 'node:net'
import { isPublic } from '../shared/public-address.js'
import { invalid } from './settings-error.js'

const resolve: LookupFunction = (host, { all }, done) => {
  lookup(host, { all: true }).then(
    (rows) => {
      if (!rows.length || rows.some((r) => !isPublic(r.address))) done(new Error('Invalid address.'), '')
      else if (all) done(null, rows)
      else done(null, rows[0]!.address, rows[0]!.family)
    },
    (e) => done(e, ''),
  )
}
export type Request = {
  body?: string
  headers?: Record<string, string>
  signal?: AbortSignal
  rpcId?: number
  allowLoopback?: boolean
}
export type Reply = { status: number; data: unknown; session?: string }
function target(address: string, allowLoopback?: boolean) {
  const url = new URL(address)
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const loopback = host === '127.0.0.1' || host === '::1' || host === 'localhost'
  if (loopback && !allowLoopback) invalid()
  if (url.username || url.password || url.hash || (!loopback && isIP(host) && !isPublic(host))) invalid()
  if (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) invalid()
  if (host === 'localhost') url.hostname = '127.0.0.1'
  return url
}
export async function send(
  address: string,
  { body, headers, signal, rpcId, allowLoopback }: Request = {},
): Promise<Reply> {
  const url = target(address, allowLoopback)
  const timeout = AbortSignal.timeout(30_000)
  const transport = url.protocol === 'https:' ? https : http
  const res = await new Promise<http.IncomingMessage>((done, fail) => {
    transport
      .request(
        url,
        {
          method: body === undefined ? 'GET' : 'POST',
          headers,
          agent: false,
          lookup: resolve,
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        },
        done,
      )
      .on('error', fail)
      .end(body)
  })
  try {
    const status = res.statusCode ?? 0
    const raw = res.headers['mcp-session-id']
    const session = typeof raw === 'string' ? raw : undefined
    if (status !== 200 && status !== 201) return { status, session, data: null }
    return { status, session, data: await decode(res, rpcId) }
  } finally {
    res.destroy()
  }
}
async function decode(res: http.IncomingMessage, id?: number) {
  const stream = res.headers['content-type']?.startsWith('text/event-stream')
  let body = '',
    size = 0
  res.setEncoding('utf8')
  for await (const chunk of res) {
    size += chunk.length
    if (size > 4_194_304) invalid()
    body += chunk
    if (!stream) continue
    const frames = body.split(/\r?\n\r?\n/)
    body = frames.pop()!
    for (const frame of frames) {
      const data = frame
        .split(/\r?\n/)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5))
        .join('\n')
      if (data) {
        const message = JSON.parse(data)
        if (message?.id === id) return message
      }
    }
  }
  if (stream) invalid()
  return body ? JSON.parse(body) : null
}
