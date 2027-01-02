// Cloudflare publishing (design 6.2). Runs cloudflared with the user's tunnel token; the dedicated external port
// checks the Cloudflare Access JWT on every request and then requires a device cookie, as on the Tailscale route.
import type { SecretBox } from '../shared/secret-box.js'
import { openToken, sealToken, rotateToken, type ProtectedToken, type RotateToken } from '../shared/protected-token.js'
import { CloudflarePatch, cloudflareIssue, type ApiError, type CloudflareStatus } from '@pitter/protocol'
import type { Hono } from 'hono'
import { createAccessVerifier, type AccessVerifier } from '../shared/access-jwt.js'
import type { Cloudflared } from './cloudflared.js'
import type { Store } from '../storage/store.js'

/** For the Cloudflare port: checks the Access JWT (Cf-Access-Jwt-Assertion). */
export type ListenerGate = (jwt: string | undefined) => Promise<boolean>
export type Listener = { port: number; close(): Promise<void> }
/** The part of the external access server this file uses (filled in by external.ts). */
export type ExternalPort = {
  setAltUrl(get: () => string | undefined): void
  listen(port: number, origins: (port: number) => string[], gate?: ListenerGate): Promise<Listener>
}

type Saved = { enabled?: boolean; hostname?: string; team?: string; aud?: string }
const KEY = 'cloudflare'
const TOKEN_KEY = 'cloudflare.token'

export class CloudflareRefused extends Error {}

export class CloudflareAccess {
  get listeningPort() {
    return this.listener?.port
  }

  private listener: Listener | undefined
  private verifier: AccessVerifier | undefined
  private openError: string | undefined
  private closing = false
  private readonly shutdown = Promise.withResolvers<undefined>()
  // Turning on, turning off and shutdown run in a single line, so overlapping requests do not overwrite each other's state.
  private queue: Promise<unknown> = Promise.resolve()

  private serial<T>(f: () => Promise<T>): Promise<T> {
    const run = this.queue.then(f, f)
    this.queue = run.catch(() => {})
    return run
  }

  constructor(
    private readonly opts: {
      store: Store
      box?: SecretBox | undefined
      ext: ExternalPort
      cloudflared: Cloudflared
      /** Local port the tunnel service points to (default 47802, 0 for a free port). */
      port: number
      fetch?: typeof fetch
      log(line: string): void
    },
  ) {
    opts.ext.setAltUrl(() => this.url())
  }

  private saved(): Saved {
    return this.opts.store.getSetting<Saved>(KEY, {})
  }

  private stored() {
    return this.opts.store.getSetting<string | ProtectedToken | undefined>(TOKEN_KEY, undefined)
  }

  private async readToken() {
    const value = this.stored()
    if (typeof value !== 'string') return value ? openToken(this.opts.box, TOKEN_KEY, value) : undefined
    if (this.opts.box && value) {
      const sealed = await sealToken(this.opts.box, TOKEN_KEY, value)
      if (this.closing || this.stored() !== value)
        throw new CloudflareRefused('The tunnel settings changed. Try again.')
      this.opts.store.setSetting(TOKEN_KEY, sealed)
    }
    return value
  }

  reseal(change: RotateToken) {
    return this.serial(async () => {
      if (this.closing) throw Error('Tunnel stopped')
      const before = this.stored()
      if (!before || typeof before === 'string') return
      const next = await Promise.race([rotateToken(this.opts.box, TOKEN_KEY, before, change), this.shutdown.promise])
      // Returning success would let the desktop delete the old key.
      if (this.closing) throw Error('Tunnel stopped')
      const current = this.stored()
      if (!next || !current || typeof current === 'string' || current.sealed !== before.sealed) return
      this.opts.store.setSetting(TOKEN_KEY, next.value)
      if (this.saved().enabled && !this.listener) await this.open(next.token)
    })
  }

  /** The public address when it is on and the port is open. */
  url(): string | undefined {
    const s = this.saved()
    return s.enabled && this.listener && s.hostname ? `https://${s.hostname}` : undefined
  }

  async resume(): Promise<void> {
    await this.serial(async () => {
      try {
        if (this.closing) return
        // Stop waiting for the startup prompt on shutdown. Listener work stays serialized.
        const token = await Promise.race([this.readToken(), this.shutdown.promise])
        if (!this.closing && this.saved().enabled && !this.listener) await this.open(token)
      } catch {
        this.openError = 'Could not open the tunnel token. Unlock the keychain and try again.'
        this.opts.log(this.openError)
      }
    })
  }

  status(): CloudflareStatus {
    const s = this.saved()
    const enabled = s.enabled === true
    const run = this.opts.cloudflared.status()
    const state = !enabled ? 'off' : this.listener ? run.state : 'error'
    const error = !enabled ? undefined : this.listener ? run.error : this.openError
    const url = this.url()
    return {
      enabled,
      ...(s.hostname ? { hostname: s.hostname } : {}),
      ...(s.team ? { team: s.team } : {}),
      ...(s.aud ? { aud: s.aud } : {}),
      tokenSet: !!this.stored(),
      state,
      ...(error ? { error } : {}),
      ...(url ? { url } : {}),
      ...(this.listener ? { port: this.listener.port } : {}),
    }
  }

  patch(p: CloudflarePatch): Promise<CloudflareStatus> {
    return this.serial(() => this.apply(p))
  }

  private async apply(p: CloudflarePatch): Promise<CloudflareStatus> {
    const prev = this.saved()
    const { token, enabled, ...fields } = p as Omit<CloudflarePatch, 'enabled'> & { enabled?: boolean }
    const next: Saved = { ...prev, ...fields, ...(enabled !== undefined ? { enabled } : {}) }
    let nextToken: string | undefined
    let sealed: ProtectedToken | undefined
    try {
      if (token !== undefined) sealed = await sealToken(this.opts.box, TOKEN_KEY, token)
      nextToken = token ?? (next.enabled ? await this.readToken() : undefined)
    } catch {
      throw new CloudflareRefused('Could not access the tunnel token. Unlock the keychain and try again.')
    }
    if (next.enabled && (!next.hostname || !next.team || !next.aud || !nextToken))
      throw new CloudflareRefused('The host name, team name, AUD tag and tunnel token are all required to turn it on.')
    this.opts.store.transaction(() => {
      this.opts.store.setSetting(KEY, next)
      if (sealed) this.opts.store.setSetting(TOKEN_KEY, sealed)
    })
    if (!next.enabled) await this.shut()
    else if (!this.listener) await this.open(nextToken)
    else {
      // If changed while on, switch the verifier and tunnel to the new values.
      if (next.team !== prev.team || next.aud !== prev.aud) this.verifier = this.makeVerifier(next)
      if (token !== undefined) this.opts.cloudflared.start(token)
    }
    return this.status()
  }

  close(): Promise<void> {
    this.closing = true
    this.shutdown.resolve(undefined)
    return this.serial(() => this.stopAll())
  }

  private async stopAll(): Promise<void> {
    await this.opts.cloudflared.stop()
    const l = this.listener
    this.listener = undefined
    await l?.close()
  }

  private makeVerifier(s: Saved): AccessVerifier {
    return createAccessVerifier({ team: s.team!, aud: s.aud!, ...(this.opts.fetch ? { fetch: this.opts.fetch } : {}) })
  }

  private async open(token: string | undefined): Promise<void> {
    const s = this.saved()
    if (!s.hostname || !s.team || !s.aud || !token) return
    this.verifier = this.makeVerifier(s)
    try {
      this.listener = await this.opts.ext.listen(
        this.opts.port,
        () => {
          const h = this.saved().hostname
          return h ? [`https://${h}`] : []
        },
        (jwt) => this.verifier?.verify(jwt) ?? Promise.resolve(false),
      )
      this.openError = undefined
    } catch (e) {
      // Even if the port cannot be opened, keep the on setting (the status shows the error, and it opens again on restart).
      this.openError = (e as Error).message
      this.opts.log(`could not open the Cloudflare port: ${this.openError}`)
      return
    }
    this.opts.cloudflared.start(token)
  }

  private async shut(): Promise<void> {
    this.verifier = undefined
    this.openError = undefined
    await this.stopAll()
  }
}

/** Cloudflare settings. Phones must open the lock. */
export function mountCloudflareRoutes(app: Hono, cf: CloudflareAccess): void {
  app.get('/api/v1/remote/cloudflare', (c) => c.json(cf.status()))
  app.patch('/api/v1/remote/cloudflare', async (c) => {
    const body = CloudflarePatch.safeParse(await c.req.json().catch(() => null))
    if (!body.success) {
      const field = cloudflareIssue(body.error)
      return c.json(
        {
          code: 'bad_request',
          message: field ? `Cloudflare setting is not valid: ${field}` : 'The Cloudflare settings are not valid.',
          ...(field ? { field } : {}),
        } satisfies ApiError,
        400,
      )
    }
    try {
      return c.json(await cf.patch(body.data))
    } catch (e) {
      if (e instanceof CloudflareRefused)
        return c.json({ code: 'bad_request', message: e.message } satisfies ApiError, 400)
      throw e
    }
  })
}
