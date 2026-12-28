import { createHmac, randomBytes } from 'node:crypto'
import * as z from 'zod'
import type { McpState } from '@pitter/protocol'

const signingKey = randomBytes(32)
const keys = z.union([z.record(z.string(), z.unknown()), z.array(z.object({ key: z.string() }))])
const server = z.object({
  name: z.string(),
  transport: z.enum(['http', 'command']),
  detail: z.string().optional(),
  command: z.string().optional(),
  args: z.array(z.string()).optional(),
  url: z.string().optional(),
  env: keys.optional(),
  headers: keys.optional(),
})
export const pasteResult = z.object({ servers: z.array(server).min(1) })
type Entry = z.infer<typeof server>
type Preview = NonNullable<McpState['preview']>['servers'][number]

function names(values: Entry['env']) {
  if (!values) return []
  return (Array.isArray(values) ? values.map((v) => v.key) : Object.keys(values)).sort()
}

// The pinned host returns only a display string. Use JSON argument boundaries
// and key names only when the host's own execution detail agrees.
function config(source: string) {
  if (!source.trim().startsWith('{')) return []
  try {
    const data = JSON.parse(source)
    const entries = data.mcpServers ?? data.servers ?? (data.command || data.url ? { single: data } : data)
    return z.array(server.omit({ name: true, transport: true, detail: true })).parse(Object.values(entries))
  } catch {
    return []
  }
}

function displayUrl(text: string) {
  const url = new URL(text)
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Check the server address.')
  url.username = ''
  url.password = ''
  url.hash = ''
  for (const key of new Set(url.searchParams.keys())) url.searchParams.set(key, '…')
  return url.toString()
}

function displayArgs(args: string[]) {
  const secret = /^-{1,2}(?:.*[-_])?(?:token|password|secret|key|authorization|header|env|H|e)$/i
  return args.map((value, i) => {
    if (i && secret.test(args[i - 1]!)) return '…'
    const eq = value.indexOf('=')
    if (eq > 0 && secret.test(value.slice(0, eq))) return value.slice(0, eq + 1) + '…'
    if (/^https?:\/\//i.test(value)) return displayUrl(value)
    return value.replace(/^(?:Bearer\s+|Authorization:|[A-Z_][A-Z0-9_]*=).*/i, '…')
  })
}

function commandLine(entry?: Pick<Entry, 'url' | 'command' | 'args'>) {
  return entry?.url ?? (entry?.command ? [entry.command, ...(entry.args ?? [])].join(' ') : undefined)
}

export function serverPreviews(source: string, entries: Entry[]): Preview[] {
  const configs = config(source)
  return entries.map((row, i) => {
    const { name, transport } = row
    const candidate = configs[i]
    const detail = commandLine(row) ?? row.detail
    if (!detail?.trim()) throw new Error('Review the server address or command again.')
    const matched = commandLine(candidate) === detail ? candidate : undefined
    const fingerprint = createHmac('sha256', signingKey)
      .update(JSON.stringify([source, i, row]))
      .digest('hex')
    const fields = { name, fingerprint }
    if (transport === 'http')
      return { ...fields, transport, url: displayUrl(detail), headers: names(row.headers ?? matched?.headers) }
    const command = row.command ?? matched?.command
    const [program, ...rest] = detail.trim().split(/\s+/)
    return {
      ...fields,
      transport,
      command: command ?? program!,
      args: displayArgs(row.args ?? matched?.args ?? rest),
      env: names(row.env ?? matched?.env),
    }
  })
}
