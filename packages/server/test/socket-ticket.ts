import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'

export function signer() {
  const keys = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const jwk = keys.publicKey.export({ format: 'jwk' })
  const part = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url')
  return (htu: string, htm = 'POST', iat = Math.floor(Date.now() / 1000)) => {
    const text = part({ typ: 'dpop+jwt', alg: 'ES256', jwk }) + '.' + part({ htu, htm, iat, jti: randomUUID() })
    return (
      text +
      '.' +
      sign('sha256', Buffer.from(text), { key: keys.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')
    )
  }
}
export const proof = signer()

export async function ticketUrl(url: string, headers?: Record<string, string>, origin?: string) {
  const target = new URL(url)
  const path = '/api/v1/ws-ticket'
  const base = target.origin.replace(/^ws/, 'http')
  const res = await fetch(base + path, {
    method: 'POST',
    headers: headers
      ? { ...headers, dpop: proof((origin ?? base) + path) }
      : { authorization: 'Bearer test-session-token' },
  })
  if (!res.ok) throw Error('Ticket HTTP ' + res.status)
  const { ticket } = (await res.json()) as { ticket: string }
  target.searchParams.set('ticket', ticket)
  return target.href
}

/** Sign requests made by the fixture phone. Local and unauthenticated requests are unchanged. */
export function phoneFetch(input: string | URL, init: RequestInit = {}) {
  const url = new URL(input)
  const headers = new Headers(init.headers)
  const cf = headers.has('cf-access-jwt-assertion')
  if (
    !headers.has('dpop') &&
    (url.pathname === '/api/v1/pair' || headers.has('cookie') || (cf && headers.has('authorization')))
  ) {
    const origin = cf ? 'https://krill.example.com' : url.origin
    headers.set('dpop', proof(origin + url.pathname, init.method ?? 'GET'))
    return fetch(input, { ...init, headers })
  }
  return fetch(input, init)
}
