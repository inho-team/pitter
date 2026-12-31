import { randomInt } from 'node:crypto'

/** Code characters without the confusing ones (0, 1, O, I). */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const TTL_MS = 5 * 60_000
const MAX_WRONG = 5

/** The code is wrong or has expired. */
export class ClaimRefused extends Error {}

/** Registration codes usable once within 5 minutes. The value says what the code registers. */
export class OneTimeCodes<T> {
  private readonly codes = new Map<string, { value: T; expiresAt: number }>()
  private readonly failures = new Map<string, { count: number; until: number; retryAt?: number }>()

  create(value: T): { code: string; expiresAt: number } {
    let code = ''
    for (let i = 0; i < 8; i++) code += ALPHABET[randomInt(ALPHABET.length)]
    const expiresAt = Date.now() + TTL_MS
    this.codes.set(code, { value, expiresAt })
    for (const [key, item] of this.codes) if (item.expiresAt <= Date.now()) this.codes.delete(key)
    return { code, expiresAt }
  }

  /** If it matches, discards the code and returns the value. */
  take(code: string, source = 'local', verifiedKey?: string): T | undefined {
    const now = Date.now()
    for (const [key, item] of this.failures) if (item.until <= now) this.failures.delete(key)
    // Bound memory even when many distinct clients connect at once.
    // Tunnel clients share a socket address. Only a verified proof can select a separate budget.
    const identity = verifiedKey ? `phone:${verifiedKey}` : source
    const key = this.failures.size >= 4096 && !this.failures.has(identity) ? 'overflow' : identity
    const previous = this.failures.get(key)
    if (previous && previous.count >= MAX_WRONG && now < (previous.retryAt ?? previous.until)) return undefined
    const found = this.codes.get(code)
    this.codes.delete(code)
    if (found && found.expiresAt >= now) {
      if (verifiedKey) this.failures.delete(key)
      return found.value
    }
    const failure = previous ?? { count: 0, until: now + 30_000 }
    failure.count++
    if (verifiedKey && failure.count >= MAX_WRONG) {
      const delay = 30_000 * 2 ** Math.min(failure.count - MAX_WRONG, 2)
      failure.retryAt = now + delay
      failure.until = now + TTL_MS
    }
    this.failures.set(key, failure)
    return undefined
  }

  drop(when: (value: T) => boolean): void {
    for (const [code, { value }] of this.codes) if (when(value)) this.codes.delete(code)
  }

  has(code: string) {
    return (this.codes.get(code)?.expiresAt ?? 0) > Date.now()
  }
  cancel(code: string) {
    this.codes.delete(code)
  }
  /** Some code can still be used. */
  get live(): boolean {
    return [...this.codes.values()].some((c) => c.expiresAt >= Date.now())
  }
}
