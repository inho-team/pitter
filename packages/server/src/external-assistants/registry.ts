import { ExternalAssistantId } from '@pitter/protocol'
import * as z from 'zod'
import { RelayAdapter, type ExternalAssistantAdapter } from './adapter.js'
import { SlackAdapter } from './adapters/slack/adapter.js'

export class AdapterRegistry {
  readonly adapters = new Map<string, ExternalAssistantAdapter>()
  register(adapter: ExternalAssistantAdapter, enabled = false) {
    if (!enabled) return
    const id = ExternalAssistantId.parse(adapter.id)
    const c = adapter.capabilities
    if (
      this.adapters.has(id) ||
      (!c.supportsInboundPush && !c.supportsPolling) ||
      (c.supportsPolling && !adapter.pullTasks)
    )
      throw new Error('Invalid adapter registration')
    this.adapters.set(id, adapter)
  }
}

const envName = z.string().regex(/^[A-Z][A-Z0-9_]*$/)
const config = z.strictObject({
  id: ExternalAssistantId,
  enabled: z.boolean().default(false),
  hostId: z.string().min(1),
  worktreeId: z.string().min(1),
  secretEnv: envName,
  slack: z.strictObject({ channel: z.string().regex(/^[CG][A-Z0-9]+$/), tokenEnv: envName }).optional(),
})
export type Target = Pick<z.infer<typeof config>, 'hostId' | 'worktreeId'>
export function configured(env: NodeJS.ProcessEnv) {
  const registry = new AdapterRegistry()
  const settings = new Map<string, { target: Target; secret: string; scope: string }>()
  const secrets = new Set<string>()
  for (const entry of z.array(config).parse(JSON.parse(env.PITTER_EXTERNAL_ASSISTANTS ?? '[]'))) {
    if (!entry.enabled) continue
    const read = (name: string) => {
      const value = env[name]
      if (!value || value.length < 32 || secrets.has(value)) throw new Error('Missing or reused assistant credential')
      secrets.add(value)
      return value
    }
    const { id, hostId, worktreeId, slack } = entry
    const adapter = slack ? new SlackAdapter(id, slack.channel, read(slack.tokenEnv)) : new RelayAdapter(id)
    registry.register(adapter, true)
    settings.set(id, {
      target: { hostId, worktreeId },
      secret: read(entry.secretEnv),
      scope: JSON.stringify([hostId, worktreeId, slack?.channel]),
    })
  }
  return { registry, settings, secrets }
}
