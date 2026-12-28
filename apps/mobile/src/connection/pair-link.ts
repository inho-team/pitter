/** The server to connect to and the one-time code. */
type Single = { origin: string; code: string }
export type PairTarget = Single & { group?: Single[] }
export type PairProblem = 'not_pair_link' | 'needs_https' | 'bad_code'

/** Eight uppercase letters and digits without the confusable characters (0·1·O·I). Same as the server's ClaimRequest. */
const CODE = /^[A-HJ-NP-Z2-9]{8}$/

export function isPairCode(value: unknown): value is string {
  return typeof value === 'string' && CODE.test(value)
}

export type ParseOptions = {
  /** http is allowed only in development builds (emulator). */
  allowHttp?: boolean
}

function address(text: string): URL | undefined {
  // URL turns a Hangul address into xn-- and accepts it. Block it: it is an address mistyped on a Korean keyboard, or a lookalike.
  if (/[^\x21-\x7e]/.test(text)) return undefined
  try {
    const url = new URL(text)
    return url.hostname && !url.username && !url.password ? url : undefined
  } catch {
    return undefined
  }
}

function origin(url: URL, opts: ParseOptions): string | PairProblem {
  if (url.protocol === 'https:' || (url.protocol === 'http:' && opts.allowHttp)) return `${url.protocol}//${url.host}`
  return url.protocol === 'http:' ? 'needs_https' : 'not_pair_link'
}

const problem = (v: string): v is PairProblem => !v.includes('://')

/** Reads the QR code the desktop shows (`https://<address>/pair?code=<code>`). */
export function readPairLink(text: string, opts: ParseOptions = {}): PairTarget | PairProblem {
  const url = address(text.trim())
  if (!url || url.pathname !== '/pair') return 'not_pair_link'
  const at = origin(url, opts)
  if (problem(at)) return at
  const code = url.searchParams.get('code') ?? ''
  if (!isPairCode(code)) return 'bad_code'
  if (!url.hash.startsWith('#group=')) return { origin: at, code }
  const parts = url.hash.slice(7).split('&')
  const tail = /^[a-z0-9-]+\.([a-z0-9-]+\.ts\.net)(?::[1-9][0-9]{0,4})?$/
  const domain = tail.exec(url.host)?.[1]
  if (url.protocol !== 'https:' || !domain || parts.length > 7) return 'not_pair_link'
  const seen = new Set([at])
  const group: Single[] = []
  for (const part of parts) {
    const [host, key, ...extra] = part.split('=')
    if (!host || !isPairCode(key) || extra.length || tail.exec(host)?.[1] !== domain) return 'not_pair_link'
    const peer = address('https://' + host)
    if (!peer || seen.has(peer.origin)) return 'not_pair_link'
    seen.add(peer.origin)
    group.push({ origin: peer.origin, code: key })
  }
  return { origin: at, code, group }
}

/** An address and code typed by hand. The address may leave out https://. */
export function readTyped(host: string, code: string, opts: ParseOptions = {}): PairTarget | PairProblem {
  const text = host.trim()
  const url = address(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`)
  if (!text || !url || !['/', '/pair'].includes(url.pathname)) return 'not_pair_link'
  const at = origin(url, opts)
  if (problem(at)) return at
  const clean = code.replace(/[\s-]/g, '').toUpperCase()
  if (url.hash.startsWith('#group=')) {
    if (url.searchParams.get('code') !== clean) return 'bad_code'
    return readPairLink(url.href, opts)
  }
  return CODE.test(clean) ? { origin: at, code: clean } : 'bad_code'
}
