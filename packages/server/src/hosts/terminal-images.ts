import { randomBytes } from 'node:crypto'
import type { AgentImage } from '@pitter/protocol'

type Grant = {
  host: string
  device: string | null
  valid: () => boolean
  read: (index: number) => Promise<AgentImage>
}
export class TerminalImages {
  private readonly grants = new Map<string, Grant>()
  issue(grant: Grant) {
    const key = randomBytes(32).toString('hex')
    this.grants.set(key, grant)
    return key
  }
  drop(key: string) {
    this.grants.delete(key)
  }
  async read(host: string, device: string | null, key: string, index: number): Promise<AgentImage> {
    const grant = this.grants.get(key)
    if (!grant || grant.host !== host || grant.device !== device || !grant.valid()) return { ok: false }
    const image = await grant.read(index)
    return this.grants.get(key) === grant && grant.valid() ? image : { ok: false }
  }
}
