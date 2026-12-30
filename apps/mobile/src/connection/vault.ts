import type { Credentials } from './api'

/** The phone's secure storage (Keychain, Keystore). */
export type SecretStore = {
  get(): Promise<string | null>
  set(value: string): Promise<void>
  remove(): Promise<void>
}
/** A marker that disappears along with the app when it is deleted. */
export type InstallMark = { exists(): boolean; create(): void }

export type Registration = Credentials & { alternates?: Credentials[] }

// A malformed binding must fail locally, never fall back to the legacy signing key.
function binding(c: Partial<Credentials>) {
  return c.proofKey === undefined ? {} : { proofKey: typeof c.proofKey === 'string' ? c.proofKey : '' }
}

function alternative(input: unknown): input is Credentials {
  if (!input || typeof input !== 'object') return false
  const c = input as Partial<Credentials>
  if (typeof c.origin !== 'string' || typeof c.token !== 'string' || !c.token || typeof c.deviceName !== 'string')
    return false
  try {
    const u = new URL(c.origin)
    return u.protocol === 'https:' && u.origin === c.origin
  } catch {
    return false
  }
}

/** Each server has its own phone registration. Never forward a token to another origin. */
export class Vault {
  constructor(
    private readonly secrets: SecretStore,
    private readonly mark: InstallMark,
  ) {}

  async load(): Promise<Registration | undefined> {
    if (!this.mark.exists()) {
      // iOS can keep Keychain values after the app is deleted. A newly installed app does not use an old registration.
      await this.secrets.remove()
      this.mark.create()
      return undefined
    }
    const text = await this.secrets.get()
    if (!text) return undefined
    try {
      const c = JSON.parse(text) as Partial<Registration>
      if (typeof c.origin === 'string' && typeof c.token === 'string' && typeof c.deviceName === 'string') {
        const active = { ...binding(c), origin: c.origin, token: c.token, deviceName: c.deviceName }
        if (!Array.isArray(c.alternates)) return active
        const seen = new Set([c.origin])
        const alternates: Credentials[] = []
        for (const entry of c.alternates) {
          if (!alternative(entry) || seen.has(entry.origin)) continue
          seen.add(entry.origin)
          alternates.push({ ...binding(entry), origin: entry.origin, token: entry.token, deviceName: entry.deviceName })
        }
        return { ...active, alternates }
      }
    } catch {
      // A value that cannot be read is deleted below.
    }
    await this.secrets.remove()
    return undefined
  }

  private pending = Promise.resolve()
  private enqueue(write: () => Promise<void>) {
    const result = this.pending.then(write)
    this.pending = result.catch(() => {})
    return result
  }
  save(c: Registration): Promise<void> {
    const json = JSON.stringify(c)
    return this.enqueue(() => this.secrets.set(json))
  }

  clear(): Promise<void> {
    return this.enqueue(() => this.secrets.remove())
  }
}
