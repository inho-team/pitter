import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { existsSync, readFileSync, rmSync, renameSync, writeFileSync } from 'node:fs'
import { koreanText } from '@pitter/protocol'
import { CalendarAuthError, GoogleAuthError, type GoogleAuth } from '@pitter/server'
import type { Cipher } from './login-store.js'

type Client = { client_id: string; client_secret: string }
type Credentials = Client & { refresh_token: string }
type Options = {
  scope?: typeof calendarScope | typeof driveScope
  file: string
  cipher?: Cipher
  credentials(): Promise<Client>
  open(url: string): Promise<void>
  /** Whether the app is in Korean. */
  ko?: () => boolean
  request?: (url: string, options: RequestInit) => Promise<Response>
}
export const calendarScope = 'https://www.googleapis.com/auth/calendar.events.owned'
export const driveScope = 'https://www.googleapis.com/auth/drive'
function signIn(scope: string) {
  return scope === calendarScope ? new CalendarAuthError() : new GoogleAuthError('signin')
}
async function storage<T>(operation: () => Promise<T>) {
  try {
    return await operation()
  } catch {
    throw new GoogleAuthError('storage')
  }
}

async function authorize(client: Client, scope: string, { open, ko }: Pick<Options, 'open' | 'ko'>) {
  const state = randomBytes(32).toString('base64url')
  const verifier = randomBytes(48).toString('base64url')
  const result = Promise.withResolvers<string>()
  const server = createServer((req, res) => {
    const url = URL.parse(req.url ?? '/', 'http://127.0.0.1')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'text/plain; charset=utf-8')
    if (req.method !== 'GET' || !url || url.pathname !== '/' || url.searchParams.get('state') !== state) {
      res.writeHead(400).end('Invalid OAuth response')
      return
    }
    const code = url.searchParams.get('code')
    const done = 'Check the connection result in the Pitter app. You can close this window.'
    res.end(ko?.() ? koreanText(done) : done)
    if (code) result.resolve(code)
    else result.reject(signIn(scope))
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const timer = setTimeout(() => result.reject(signIn(scope)), 180000)
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw signIn(scope)
    const redirect_uri = 'http://127.0.0.1:' + address.port + '/'
    const params = new URLSearchParams({
      client_id: client.client_id,
      redirect_uri,
      response_type: 'code',
      scope,
      access_type: 'offline',
      prompt: 'select_account consent',
      state,
      code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    })
    // A browser that will not take the sign-in page is the same as a sign-in that did not finish.
    void open('https://accounts.google.com/o/oauth2/v2/auth?' + params).catch(() => result.reject(signIn(scope)))
    const code = await result.promise
    return { code, code_verifier: verifier, redirect_uri, grant_type: 'authorization_code' }
  } finally {
    clearTimeout(timer)
    server.close()
    server.closeAllConnections()
  }
}
// Allow another attempt even if the system approval window does not respond.
// Write the file only after this function succeeds, so a late response does not overwrite a newer connection.
async function waitForStorage<T>(operation: Promise<T>): Promise<T> {
  const timeout = Promise.withResolvers<never>()
  const timer = setTimeout(() => timeout.reject(new Error('Credential storage timed out')), 60_000)
  try {
    return await Promise.race([operation, timeout.promise])
  } finally {
    clearTimeout(timer)
  }
}

export function googleAuth(o: Options): GoogleAuth {
  const scope = o.scope ?? calendarScope
  let saved: Credentials | undefined
  let cached: { access: string; until: number } | undefined
  let refreshing: Promise<string> | undefined
  let connecting = false
  let generation = 0
  const requestToken = async (fields: Record<string, string>) => {
    const response = await (o.request ?? fetch)('https://oauth2.googleapis.com/token', {
      method: 'POST',
      body: new URLSearchParams(fields),
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    })
    if (response.status === 400 || response.status === 401 || response.status === 403) throw signIn(scope)
    if (!response.ok) throw new GoogleAuthError('network')
    const data = (await response.json()) as {
      access_token: string
      expires_in: number
      refresh_token?: string
      scope?: string
    }
    if (!data.access_token || !data.expires_in || (data.scope && !data.scope.split(' ').includes(scope)))
      throw signIn(scope)
    return {
      token: { access: data.access_token, until: Date.now() + (data.expires_in - 60) * 1000 },
      refresh: data.refresh_token,
    }
  }
  const exchange = async (fields: Record<string, string>) => {
    try {
      return await requestToken(fields)
    } catch (e) {
      if (e instanceof CalendarAuthError || e instanceof GoogleAuthError) throw e
      throw new GoogleAuthError('network')
    }
  }
  const seal = async (record: Credentials, wanted: () => boolean) => {
    if (!o.cipher) return
    const encrypted = await waitForStorage(o.cipher.seal(JSON.stringify({ ...record, scope })))
    if (!wanted()) return
    const tmp = o.file + '.' + randomBytes(8).toString('hex')
    try {
      writeFileSync(tmp, encrypted, { mode: 0o600, flag: 'wx' })
      renameSync(tmp, o.file)
    } finally {
      rmSync(tmp, { force: true })
    }
  }
  const refresh = async () => {
    const current = generation
    let info = saved
    const fromFile = !info && !!o.cipher && existsSync(o.file)
    if (fromFile) {
      const record = await storage(
        async () =>
          JSON.parse(await waitForStorage(o.cipher!.open(readFileSync(o.file)))) as Credentials & { scope?: string },
      )
      // Only Calendar had credentials before the scope was included in the sealed record.
      if ((record.scope ?? calendarScope) !== scope) throw signIn(scope)
      const { client_id, client_secret, refresh_token } = record
      if (![client_id, client_secret, refresh_token].every((value) => typeof value === 'string' && value.length > 0))
        throw signIn(scope)
      info = { client_id, client_secret, refresh_token }
    }
    if (!info || current !== generation) throw signIn(scope)
    const { token } = await exchange({ ...info, grant_type: 'refresh_token' })
    if (current !== generation) throw signIn(scope)
    saved = info
    cached = token
    // It may be locked with the key from when the app was named krill. Lock it again with the current key. If that fails, it can still be opened next time.
    if (fromFile) void seal(info, () => current === generation).catch(() => undefined)
    return token.access
  }
  return {
    status: () => ({ connected: !!saved || (!!o.cipher && existsSync(o.file)), temporary: !o.cipher }),
    async connect() {
      if (connecting || saved || (o.cipher && existsSync(o.file))) throw signIn(scope)
      if (scope === driveScope && !o.cipher) throw new GoogleAuthError('storage')
      connecting = true
      try {
        const credentials = await o.credentials()
        const client = { client_id: credentials.client_id, client_secret: credentials.client_secret }
        if (!client.client_id?.endsWith('.apps.googleusercontent.com') || !client.client_secret) throw signIn(scope)
        const { token, refresh } = await exchange({ ...client, ...(await authorize(client, scope, o)) })
        if (!refresh) throw signIn(scope)
        const record = { ...client, refresh_token: refresh }
        await storage(() => seal(record, () => true))
        saved = record
        cached = token
      } finally {
        connecting = false
      }
    },
    async disconnect() {
      if (connecting) throw signIn(scope)
      if (o.cipher) {
        try {
          rmSync(o.file, { force: true })
        } catch {
          throw new GoogleAuthError('storage')
        }
      }
      generation++
      cached = undefined
      saved = undefined
    },
    async token() {
      if (cached && cached.until > Date.now()) return cached.access
      return (refreshing ??= refresh().finally(() => {
        refreshing = undefined
      }))
    },
  }
}
