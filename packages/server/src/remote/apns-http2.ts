import { connect, type ClientHttp2Session } from 'node:http2'

export type Post = (
  url: string,
  headers: Record<string, string>,
  body: string,
  timeoutMs: number,
) => Promise<{ status: number; body: string; retryAfter?: string }>

const sessions = new Map<string, ClientHttp2Session>()

function appleSession(origin: string) {
  const existing = sessions.get(origin)
  if (existing && !existing.closed && !existing.destroyed) return existing
  const session = connect(origin)
  sessions.set(origin, session)
  const forget = () => {
    if (sessions.get(origin) === session) sessions.delete(origin)
  }
  session.once('close', forget)
  session.on('error', forget)
  session.once('goaway', () => {
    forget()
    session.close()
  })
  session.setTimeout(60_000, () => session.close())
  session.unref()
  return session
}

/** APNs accepts only HTTP/2. Node's fetch is HTTP/1.1, so send it separately. */
export const postHttp2: Post = (url, headers, body, timeoutMs) =>
  new Promise((resolve, reject) => {
    const { origin, pathname } = new URL(url)
    const session = appleSession(origin)
    const req = session.request({ ...headers, ':method': 'POST', ':path': pathname })
    const timer = setTimeout(() => req.destroy(new Error('APNs timed out')), timeoutMs)
    req.on('error', reject)
    req.once('close', () => {
      clearTimeout(timer)
      reject(new Error('APNs stream closed without a response'))
    })
    let status = 0
    let text = ''
    let retryAfter: string | undefined
    req.setEncoding('utf8')
    req.on('response', (h) => {
      status = Number(h[':status'] ?? 0)
      const header = h['retry-after']
      if (typeof header === 'string') retryAfter = header
    })
    req.on('data', (d: string) => (text += d))
    req.on('end', () => {
      clearTimeout(timer)
      if (req.rstCode) return reject(new Error('APNs stream reset'))
      if (status) resolve({ status, body: text, ...(retryAfter === undefined ? {} : { retryAfter }) })
      else reject(new Error('APNs did not answer'))
    })
    req.end(body)
  })
