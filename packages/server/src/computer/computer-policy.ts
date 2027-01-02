import type { ComputerPolicy, ComputerPolicyChange } from '@pitter/protocol'
import * as z from 'zod'
import type { Store } from '../storage/store.js'
import { LookupError } from '../shared/errors.js'
import { sensitiveApps } from '@pitter/protocol'
import { matches, blockedApp } from './computer-apps.js'

const priority = ['deny', 'exec-allow', 'read', 'exec-ask'] as const
const Rule = z.object({
  appId: z.string().min(1),
  mode: z.enum(priority),
  title: z.string().optional(),
  until: z.number().optional(),
})
const Named = z.object({ appId: z.string().min(1) })

/** A rule that cannot be read blocks its app. Without the app's name it could be about any app, so nothing is returned. */
function readRules(saved: unknown): ComputerPolicy[] | undefined {
  if (!Array.isArray(saved)) return undefined
  const rules: ComputerPolicy[] = []
  for (const row of saved as unknown[]) {
    const named = Named.safeParse(row)
    if (!named.success) return undefined
    rules.push(Rule.safeParse(row).success ? (row as ComputerPolicy) : { appId: named.data.appId, mode: 'deny' })
  }
  return rules
}

function effective(rule: ComputerPolicy, now: number): ComputerPolicy {
  return rule.mode === 'exec-allow' && !(rule.until && rule.until > now)
    ? { appId: rule.appId, mode: 'exec-ask' }
    : rule
}
export class ComputerPolicies {
  /** undefined when the saved rules cannot be read. Every app stays blocked until the user saves a rule. */
  private readonly rules = new Map<string, ComputerPolicy[] | undefined>()
  constructor(
    private store: Store,
    private log: (line: string) => void,
  ) {
    for (const { hostId, rules } of store.computerPolicies.list()) this.rules.set(hostId, readRules(rules))
  }
  unreadable(host: string) {
    return this.rules.has(host) && !this.rules.get(host)
  }
  list(host: string, now = Date.now()) {
    return (this.rules.get(host) ?? []).map((rule) => effective(rule, now))
  }
  resolve(host: string, app: string, now = Date.now()): ComputerPolicy | undefined {
    if (this.unreadable(host)) return { appId: app.toLowerCase(), mode: 'deny' }
    return this.list(host, now)
      .filter((rule) => matches(rule.appId, app.toLowerCase()))
      .sort((a, b) => priority.indexOf(a.mode) - priority.indexOf(b.mode))[0]
  }
  masks(host: string) {
    return [
      ...sensitiveApps(),
      ...this.list(host)
        .filter((r) => r.mode === 'deny')
        .map(({ appId, title }) => ({ appId, ...(title ? { title } : {}) })),
    ]
  }
  change(host: string, input: ComputerPolicyChange, actor: string, now = Date.now()) {
    const appId = input.appId.toLowerCase()
    const mode = input.mode
    if (mode !== 'deny' && mode !== 'remove' && (blockedApp(appId, 'darwin') || blockedApp(appId, 'win32')))
      throw new LookupError(403, 'This app is always blocked.')
    const rules = this.list(host, now).filter((rule) => rule.appId !== appId)
    const until = mode === 'exec-allow' ? now + input.minutes * 60000 : undefined
    if (mode !== 'remove')
      rules.push({
        appId,
        mode,
        ...(until ? { until } : {}),
        ...(mode === 'deny' && input.title ? { title: input.title } : {}),
      })
    if (rules.length > 48) throw new LookupError(400, 'Remove an app rule before adding another.')
    this.store.computerPolicies.save(host, { hostId: host, rules }, now)
    this.rules.set(host, rules)
    this.log(`app policy: ${actor} ${appId} ${mode} ${until ?? '-'}`)
  }
  prune(known: Set<string>) {
    for (const host of this.rules.keys())
      if (!known.has(host)) {
        this.store.computerPolicies.delete(host)
        this.rules.delete(host)
      }
  }
}

// The adapter has no trustworthy overlap geometry. Suppress the entire image on either side of the read.
export async function screenshotReason(
  w: { platform: string },
  guard: () => string,
  rules: { appId: string }[],
  list: () => Promise<{ id: string | null }[]>,
) {
  const secure = 'Secure keyboard input is active. Screenshot withheld.'
  const blocked = 'A sensitive window may be visible. Screenshot withheld.'
  if (guard() === 'secure') return secure
  if (w.platform === 'darwin' && guard() !== 'armed') return blocked
  try {
    const apps = await list()
    if (guard() === 'secure') return secure
    if (!apps.length || (w.platform === 'darwin' && guard() !== 'armed')) return blocked
    return apps.some((a) => !a.id || rules.some((rule) => matches(rule.appId, a.id!.toLowerCase())))
      ? blocked
      : undefined
  } catch {
    return blocked
  }
}
