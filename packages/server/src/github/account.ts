import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from '../diagnostics/sync-fs.js'
import { GitHubDevice, GitHubLogin, GitHubProfile, type GitHubProgress } from '@pitter/protocol'
import * as z from 'zod'
import type { SecretBox } from '../shared/secret-box.js'

const user = z.object({
  id: z.int().positive(),
  login: GitHubLogin,
  avatar_url: GitHubProfile.shape.avatarUrl.unwrap(),
})
const token = z.object({
  access_token: z.string().min(1),
  scope: z.string().optional(),
  expires_in: z.int().positive().optional(),
  refresh_token: z.string().optional(),
  refresh_token_expires_in: z.int().positive().optional(),
})
type Saved = {
  login: string
  userId: number
  avatarUrl: string
  accessToken: string
  refreshToken?: string
  accessExpiresAt?: number
  refreshExpiresAt?: number
  connectedAt: number
  clientId: string
}
type Flow = GitHubDevice & { deviceCode: string; next: number; owner: string }
type Options = { clientId: string; file: string; box?: SecretBox; request?: typeof fetch; now?: () => number }
const narrow = (s: string | null) => s?.trim() === 'read:user'
const invalid = () => new Error('GitHub sign-in unavailable')
class Rejected extends Error {}

export class GitHubAccount {
  private current?: Saved
  private generation = 0
  private flow?: Flow
  private pending?: Promise<GitHubProgress>
  private loading?: Promise<void>
  private renewing?: Promise<Saved>
  private reauth = false
  private readonly now: () => number
  private readonly request: typeof fetch
  constructor(private o: Options) {
    this.now = o.now ?? Date.now
    this.request = o.request ?? fetch
  }
  private async read() {
    const { file, box, clientId } = this.o
    const generation = this.generation
    if (!box || !existsSync(file)) return
    const value = JSON.parse(await box.open(readFileSync(file))) as Saved
    if (generation === this.generation && value.clientId === clientId) this.current = value
  }
  private async save(record: Saved, generation: number) {
    const { file, box } = this.o
    const encrypted = box && (await box.seal(JSON.stringify(record)))
    if (generation !== this.generation || (this.flow && this.flow.expiresAt <= this.now())) throw invalid()
    if (encrypted) {
      const tmp = file + '.' + randomUUID()
      try {
        writeFileSync(tmp, encrypted, { flag: 'wx', mode: 0o600 })
        renameSync(tmp, file)
      } finally {
        rmSync(tmp, { force: true })
      }
    }
    this.current = record
    this.reauth = false
    this.loading = Promise.resolve()
    return record
  }
  cancel(owner?: string) {
    if (owner && this.flow && this.flow.owner !== owner) throw invalid()
    this.generation++
    this.flow = undefined
    this.pending = undefined
  }
  disconnect() {
    this.cancel()
    this.renewing = undefined
    this.reauth = false
    this.loading = Promise.resolve()
    this.current = undefined
    if (this.o.box) rmSync(this.o.file, { force: true })
  }
  private async post(path: string, fields: Record<string, string>) {
    const res = await this.request('https://github.com/login/' + path, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      headers: { accept: 'application/json' },
      body: new URLSearchParams({ client_id: this.o.clientId, ...fields }),
    })
    const data = (await res.json()) as Record<string, unknown>
    // Status alone can mean throttling or a client configuration error.
    if (fields.grant_type === 'refresh_token' && (res.ok || [400, 401, 403].includes(res.status))) {
      if (data.error === 'invalid_grant' || data.error === 'bad_refresh_token' || data.error === 'expired_token')
        throw new Rejected()
    }
    if (!res.ok) throw invalid()
    return data
  }
  private requestUser(access: string) {
    return this.request('https://api.github.com/user', {
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      headers: { authorization: 'Bearer ' + access, accept: 'application/vnd.github+json' },
    })
  }
  private async user(access: string, refreshGeneration?: number) {
    let res = await this.requestUser(access).catch(() => undefined)
    // A refresh may already have rotated the token. Retry only the read, never the exchange.
    if ((!res || res.status >= 500) && refreshGeneration === this.generation && !res?.headers.has('retry-after')) {
      void res?.body?.cancel().catch(() => undefined)
      res = await this.requestUser(access)
    }
    if (!res) throw invalid()
    if (res.status === 401) throw new Rejected()
    if (!res.ok) throw invalid()
    const scope = res.headers.get('x-oauth-scopes')
    if (scope === null) throw invalid()
    if (!narrow(scope)) throw new Rejected()
    return user.parse(await res.json())
  }
  private async accept(raw: unknown, generation: number, old?: Saved) {
    const data = token.parse(raw)
    if (data.scope !== undefined && !narrow(data.scope)) throw new Rejected()
    if (generation !== this.generation) throw invalid()
    const profile = await this.user(data.access_token, old ? generation : undefined)
    if (old && profile.id !== old.userId) throw new Rejected()
    const now = this.now()
    return this.save(
      {
        login: profile.login,
        userId: profile.id,
        avatarUrl: profile.avatar_url,
        accessToken: data.access_token,
        refreshToken: data.refresh_token,
        accessExpiresAt: data.expires_in ? now + 1000 * data.expires_in : undefined,
        refreshExpiresAt: data.refresh_token_expires_in ? now + 1000 * data.refresh_token_expires_in : undefined,
        connectedAt: old?.connectedAt ?? now,
        clientId: this.o.clientId,
      },
      generation,
    )
  }
  async start(owner: string) {
    const starting = this.generation
    await this.ready()
    if (starting !== this.generation) throw invalid()
    if (this.current || (this.flow && this.flow.expiresAt > this.now() && this.flow.owner !== owner)) throw invalid()
    this.cancel()
    const generation = this.generation
    const raw = await this.post('device/code', { scope: 'read:user' })
    const visible = GitHubDevice.parse({
      userCode: raw.user_code,
      verificationUri: raw.verification_uri,
      interval: Math.max(5, Number(raw.interval ?? 5)),
      expiresAt: this.now() + 1000 * Math.min(900, Number(raw.expires_in)),
    })
    if (this.generation !== generation || typeof raw.device_code !== 'string' || !raw.device_code) throw invalid()
    this.flow = { ...visible, owner, deviceCode: raw.device_code, next: this.now() + visible.interval * 1000 }
    return visible
  }
  async poll(owner: string): Promise<GitHubProgress> {
    const flow = this.flow
    if (!flow || flow.owner !== owner) return { state: 'expired' }
    if (this.now() >= flow.expiresAt) {
      this.cancel()
      return { state: 'expired' }
    }
    if (this.pending) return this.pending
    if (this.now() < flow.next) return { state: 'pending', interval: flow.interval }
    return (this.pending = this.exchange(flow).finally(() => {
      if (this.flow === flow || !this.flow) this.pending = undefined
    }))
  }
  private async exchange(flow: Flow): Promise<GitHubProgress> {
    const generation = this.generation
    try {
      const raw = await this.post('oauth/access_token', {
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        device_code: flow.deviceCode,
      })
      if (this.flow !== flow || this.now() >= flow.expiresAt) return { state: 'expired' }
      if (raw.error === 'slow_down') flow.interval += 5
      if (raw.error === 'authorization_pending' || raw.error === 'slow_down') {
        flow.next = this.now() + 1000 * flow.interval
        return { state: 'pending', interval: flow.interval }
      }
      if (raw.error === 'access_denied') return { state: 'denied' }
      if (raw.error === 'expired_token') return { state: 'expired' }
      await this.accept(raw, generation)
      return { state: 'connected' }
    } catch {
      return { state: this.now() >= flow.expiresAt ? 'expired' : 'error' }
    } finally {
      if (this.flow === flow && flow.next <= this.now()) this.flow = undefined
    }
  }
  private ready() {
    return (this.loading ??= this.read().catch(() => {
      this.loading = undefined
      throw invalid()
    }))
  }
  private async refresh(old: Saved): Promise<Saved> {
    const generation = this.generation
    try {
      if (!old.refreshToken || (old.refreshExpiresAt && old.refreshExpiresAt <= this.now())) throw new Rejected()
      const data = await this.post('oauth/access_token', {
        grant_type: 'refresh_token',
        refresh_token: old.refreshToken,
      })
      return await this.accept(data, generation, old)
    } catch (e) {
      if (e instanceof Rejected && this.generation === generation && this.current === old) {
        this.disconnect()
        this.reauth = true
      }
      throw invalid()
    }
  }
  get sessionVersion() {
    return this.generation
  }
  get connected() {
    return !!this.current
  }
  async verifiedLogin() {
    await this.ready()
    const record = this.current
    if (!record) throw invalid()
    if (record.accessExpiresAt && this.now() >= record.accessExpiresAt - 60000) {
      return (
        await (this.renewing ??= this.refresh(record).finally(() => {
          this.renewing = undefined
        }))
      ).login
    }
    try {
      const profile = await this.user(record.accessToken)
      if (profile.id !== record.userId || profile.login !== record.login) throw new Rejected()
      if (record !== this.current) throw invalid()
      return profile.login
    } catch (e) {
      if (e instanceof Rejected && this.current === record) {
        this.disconnect()
        this.reauth = true
      }
      throw invalid()
    }
  }
  async profile(canManage: boolean, canReport: boolean): Promise<GitHubProfile> {
    await this.ready()
    const current = this.current
    if (current?.accessExpiresAt && this.now() >= current.accessExpiresAt - 60000)
      await this.verifiedLogin().catch(() => undefined)
    return {
      available: true,
      connected: !!this.current,
      canManage,
      canReport,
      needsReauth: this.reauth,
      temporary: !this.o.box,
      login: this.current?.login,
      avatarUrl: this.current?.avatarUrl,
      revokeUrl: 'https://github.com/settings/connections/applications/' + this.o.clientId,
    }
  }
}
