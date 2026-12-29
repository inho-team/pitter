import { isDeepStrictEqual } from 'node:util'
import * as z from 'zod'
import type { McpOperation, McpState } from '@pitter/protocol'
import type { Store } from '../storage/store.js'
import { pluginServers } from './local-plugins.js'
import { current, replace, replacement, scan, type Candidate, type Project } from './mcp-files.js'
import { checkSecretKey, mcpHome, read, save, sign, type State, type Preview } from './mcp-state.js'
import { invalid } from './settings-error.js'

const fields = z
  .record(
    z.string().min(1).max(256),
    z
      .string()
      .min(1)
      .max(4096)
      .regex(/^[^\0]+$/),
  )
  .refine((v) => Object.keys(v).length <= 64)
const enabled = { enabled: z.literal(true).optional(), disabled: z.literal(false).optional() }
const server = z.union([
  z.strictObject({
    ...enabled,
    type: z.enum(['stdio', 'command']).optional(),
    command: z.string(),
    args: z.array(z.string()).default([]),
    env: fields.optional(),
  }),
  z.strictObject({
    ...enabled,
    type: z.enum(['http', 'streamable-http']).optional(),
    url: z.string().optional(),
    serverUrl: z.string().optional(),
    headers: fields.optional(),
    http_headers: fields.optional(),
  }),
])
type Found = NonNullable<McpState['found']>[number]
type Review = (name: string, location: unknown) => Preview
function details(row: Candidate, review: Review) {
  const value = server.parse(row.value)
  if ('command' in value) {
    const { command, args, env } = value
    return { config: review(row.name, { command, args }), fields: env ?? {} }
  }
  if (!!value.url === !!value.serverUrl || (value.headers && value.http_headers)) invalid()
  return {
    config: review(row.name, { url: value.url ?? value.serverUrl }),
    fields: value.headers ?? value.http_headers ?? {},
  }
}
const reviews = new WeakMap<Store, Set<string>>()
function describe(row: Candidate, before: string, occupied: Set<string>, review: Review): Found {
  const { agent, name, file, project } = row
  const transport = typeof row.value.command === 'string' ? 'command' : 'http'
  const key = sign([file.version, agent, name, project?.id, before])
  const projectNames = project ? [project.name] : []
  let movable = false
  let removesFrom: string[] = []
  if (!occupied.has(name.toLowerCase())) {
    try {
      const { fields } = details(row, review)
      const keys = new Set<string>()
      for (const [key, value] of Object.entries(fields)) {
        checkSecretKey(transport === 'http', key)
        if (keys.has(key.toLowerCase()) || (transport === 'http' && /[^\x20-\x7e]/.test(value))) invalid()
        keys.add(key.toLowerCase())
      }
      movable = true
      replacement(row)
      removesFrom = [agent]
    } catch {
      // A readable entry can still be copied if the provider's original document cannot be rewritten safely.
    }
  }
  return { key, name, transport, projectNames, agents: [agent], movable, removesFrom }
}
export async function importProvider(
  store: Store,
  state: State,
  projects: Project[],
  op: Extract<McpOperation, { op: 'discover' | 'copy' | 'move' }>,
  review: Review,
  install: (config: Preview, fields: Record<string, string>, workspace?: string) => Promise<void>,
): Promise<McpState> {
  const before = sign(state)
  const occupied = new Set(
    [...state.items.map((i) => i.config.name), ...pluginServers(store).map((i) => i.name)].map((s) => s.toLowerCase()),
  )
  const rows = scan(mcpHome(store), projects).map((row) => ({ row, entry: describe(row, before, occupied, review) }))
  if (op.op === 'discover') {
    reviews.set(store, new Set(rows.map((r) => r.entry.key)))
    return { found: rows.map((r) => r.entry) }
  }
  const hit = rows.find((r) => r.entry.key === op.entry.key)
  if (!hit || !hit.entry.movable || !reviews.get(store)?.has(hit.entry.key) || !isDeepStrictEqual(hit.entry, op.entry))
    invalid()
  const { row, entry } = hit
  if (op.op === 'move' && !entry.removesFrom?.includes(row.agent)) invalid()
  const next = op.op === 'move' ? replacement(row) : undefined
  const { config, fields } = details(row, review)
  await install(config, fields, row.project?.id)
  if (pluginServers(store).some((i) => i.name.toLowerCase() === row.name.toLowerCase())) invalid()
  current(row.file)
  const previous = read(store)
  save(store, state, before)
  if (next !== undefined) {
    // Commit the destination first so even a crash cannot lose the only copy.
    try {
      replace(row.file, next)
    } catch {
      save(store, previous, sign(state))
      invalid()
    }
  }
  reviews.delete(store)
  return {}
}
