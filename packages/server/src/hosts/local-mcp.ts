import { forgetMcp, manageSessions } from './mcp-sessions.js'
import { importProvider } from './mcp-import.js'
import type { Project } from './mcp-files.js'
import { mcpCatalog, mcpCatalogUrl } from '@pitter/core-runtime/mcp-catalog'
import { completeLogin, startLogin, discard } from './mcp-oauth.js'
import { connect, SignIn } from './mcp-transport.js'
import {
  checkSecretKey,
  read,
  save,
  sign,
  target,
  seal,
  watch,
  signature,
  type Preview,
  type Entry,
  type State,
} from './mcp-state.js'
export { configureMcp } from './mcp-state.js'
import { pluginServers } from './local-plugins.js'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import * as z from 'zod'
import type { McpOperation, McpState, ToolChange, ToolData } from '@pitter/protocol'
import type { Store } from '../storage/store.js'
import type { LocalProjects } from '../projects/local-projects.js'
import { invalid } from './settings-error.js'

type Page = Extract<ToolData, { page: 'mcp' }>
const name = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/)
const token = z
  .string()
  .max(1024)
  .regex(/^[a-zA-Z0-9_./@:-]+$/)
  .refine((v) => !/(token|secret|password|api[_-]?key)/i.test(v))
const config = z.union([
  z.strictObject({ command: token, args: z.array(token).max(64).default([]) }),
  z.strictObject({
    url: z
      .url({ protocol: /^https?$/ })
      .max(2048)
      .refine((value) => {
        const url = new URL(value)
        return !url.username && !url.password && !url.search && !url.hash
      }),
  }),
])
// The settings database is not a credential store. Do not accept headers, environment or URL credentials.
function review(title: string, location: unknown): Preview {
  const value = config.safeParse(location)
  if (!value.success || !name.safeParse(title).success) invalid()
  const fingerprint = sign([title, value.data])
  return 'url' in value.data
    ? { name: title, transport: 'http', ...value.data, headers: [], fingerprint }
    : { name: title, transport: 'command', ...value.data, env: [], fingerprint }
}
function parse(source: string) {
  let raw: unknown
  try {
    raw = JSON.parse(source)
  } catch {
    invalid()
  }
  const data = z.strictObject({ mcpServers: z.record(name, config) }).safeParse(raw)
  if (!data.success) invalid()
  const entries = Object.entries(data.data.mcpServers)
  if (!entries.length || entries.length > 64) invalid()
  return entries.map(([title, value]) => review(title, value))
}
function unique(state: State) {
  if (new Set(state.items.map((e) => e.config.name.toLowerCase())).size !== state.items.length) invalid()
}
function newEntry(config: Preview, workspace?: string): Entry {
  return {
    id: randomUUID(),
    config,
    agentsOff: [],
    sharedProcess: false,
    later: !workspace,
    exceptions: workspace ? [workspace] : [],
  }
}
function add(state: State, op: Extract<McpOperation, { op: 'add' }>, projects: Project[]) {
  const configs = parse(op.source)
  if (
    !isDeepStrictEqual(configs, op.preview) ||
    (op.name && configs.length !== 1) ||
    (op.workspace && !projects.some((p) => p.id === op.workspace))
  )
    invalid()
  for (const config of configs) {
    if (op.name) config.name = op.name
    state.items.push(newEntry(config, op.workspace))
  }
  unique(state)
}
async function catalog(
  store: Store,
  state: State,
  op: Extract<McpOperation, { op: 'catalogAdd' }>,
  projects: Project[],
) {
  const entry = mcpCatalog.find((e) => e.id === op.entry)
  if (!entry || state.items.some((i) => i.catalogId === entry.id)) invalid()
  const url = mcpCatalogUrl(entry, op.site)
  if (!url) invalid()
  const source = JSON.stringify({ mcpServers: { [op.name]: { url } } })
  add(state, { op: 'add', source, preview: parse(source), workspace: op.workspace }, projects)
  const item = state.items.at(-1)!
  item.catalogId = entry.id
  if (entry.id === 'github') {
    const value = op.credential?.replace(/^Bearer +/i, '')
    if (!value || /\s/.test(value)) invalid()
    item.secrets = { Authorization: await seal(store, 'Bearer ' + value) }
  } else if (op.credential) invalid()
}
async function update(store: Store, item: Entry, op: Extract<McpOperation, { op: 'update' }>) {
  if (sign(item) !== op.version) invalid()
  if (op.location) {
    item.config = review(op.newName, op.location)
    delete item.oauth
    delete item.catalogId
  } else item.config.name = op.newName
  await saveSecrets(store, item, op.secrets, !!op.location)
}
async function saveSecrets(
  store: Store,
  item: Entry,
  secrets: Extract<McpOperation, { op: 'update' }>['secrets'],
  replace = false,
) {
  const http = item.config.transport === 'http'
  const fields: Record<string, string> = {}
  const keys = new Set<string>()
  for (const row of secrets) {
    const key = row.key
    if (keys.has(key.toLowerCase())) invalid()
    keys.add(key.toLowerCase())
    checkSecretKey(http, key)
    if ('keep' in row) {
      if (replace || !Object.hasOwn(item.secrets ?? {}, key)) invalid()
      fields[key] = item.secrets![key]!
    } else {
      if (http && /[^\x20-\x7e]/.test(row.value)) invalid()
      fields[key] = await seal(store, row.value)
    }
  }
  item.secrets = fields
  if (keys.size) delete item.oauth
}
const checks = new WeakMap<Store, Map<string, AbortController>>()
async function health(
  store: Store,
  state: State,
  op: Extract<McpOperation, { op: 'check' | 'cancelCheck' }>,
): Promise<McpState> {
  const group = checks.get(store) ?? new Map<string, AbortController>()
  checks.set(store, group)
  if (op.op === 'cancelCheck') {
    group.get(op.token)?.abort()
    return {}
  }
  const item = target(state, op)
  if (group.has(op.token) || item.agentsOff.includes(op.agent) || item.config.transport !== op.transport) invalid()
  const control = new AbortController()
  group.set(op.token, control)
  const unsubscribe = watch(store, () => {
    if (!read(store).items.some((e) => signature(e) === signature(item))) control.abort()
  })
  try {
    const client = await connect(store, item, control.signal)
    const result = await client.request('tools/list', {})
    z.object({ tools: z.array(z.object({ name: z.string() })) }).parse(result)
    return { health: 'clear' }
  } catch (error) {
    return { health: error instanceof SignIn ? 'sign-in' : 'failed' }
  } finally {
    unsubscribe()
    control.abort()
    group.delete(op.token)
  }
}
async function manage(store: Store, state: State, op: McpOperation, projects: Project[]): Promise<McpState> {
  const before = sign(state)
  const visible = projects.map(({ id, name }) => ({ id, name }))
  switch (op.op) {
    case 'catalog':
      return { catalogProjects: visible }
    case 'preview':
      return { preview: { servers: parse(op.source), projects: visible } }
    case 'check':
    case 'cancelCheck':
      return health(store, state, op)
    case 'login':
      return startLogin(store, target(state, op), op.routed)
    case 'finish':
    case 'waitLogin':
    case 'cancel':
      return completeLogin(store, op)
    case 'sessions':
    case 'restart':
      return manageSessions(store, op)
    case 'discover':
    case 'copy':
    case 'move':
      return importProvider(store, state, projects, op, review, async (config, fields, workspace) => {
        const item = newEntry(config, workspace)
        const secrets = Object.entries(fields).map(([key, value]) => ({ key, value }))
        await saveSecrets(store, item, secrets)
        state.items.push(item)
        unique(state)
      })
    case 'details': {
      const item = target(state, op)
      return {
        details: {
          version: sign(item),
          keys: Object.keys(item.secrets ?? {}).map((key) => ({ key, configured: true })),
        },
      }
    }
    default:
      await mutate(store, state, op, projects)
  }
  save(store, state, before)
  return {}
}
async function mutate(store: Store, state: State, op: McpOperation, projects: Project[]) {
  switch (op.op) {
    case 'add':
      return add(state, op, projects)
    case 'catalogAdd':
      return catalog(store, state, op, projects)
    case 'files':
      state.allowed = toggle(state.allowed, op.agent, op.allowed)
      return
    case 'remove': {
      const item = target(state, op)
      discard(store, op.id)
      state.items = state.items.filter((i) => i !== item)
      return
    }
    case 'logout':
      discard(store, op.id)
      target(state, op).authRevision = randomUUID()
      delete target(state, op).oauth
      return
    case 'update':
      await update(store, target(state, op), op)
      unique(state)
      return
    default:
      invalid()
  }
}
const toggle = (list: string[], id: string, on: boolean) =>
  on ? [...new Set([...list, id])] : list.filter((i) => i !== id)
export async function mcpPage(store: Store, local: LocalProjects, change?: ToolChange): Promise<Page> {
  const projects = (await local.list()).repos
  let state = read(store)
  const before = sign(state)
  let extra: McpState = {}
  if (change?.kind === 'mcpManage') {
    try {
      extra = await manage(store, state, change.action, projects)
    } catch {
      invalid()
    }
    state = read(store)
  } else if (change) {
    if (change.kind !== 'agent' && change.kind !== 'shared' && change.kind !== 'workspace') invalid()
    const entry = state.items.find((e) => e.id === change.id)
    if (!entry) invalid()
    if (change.kind === 'agent') entry.agentsOff = toggle(entry.agentsOff, change.agent, !change.enabled)
    else if (change.kind === 'shared') entry.sharedProcess = change.enabled
    else if (change.target === null) {
      if (change.enabled !== entry.later)
        entry.exceptions = projects.filter((p) => !entry.exceptions.includes(p.id)).map((p) => p.id)
      entry.later = change.enabled
    } else {
      if (!projects.some((p) => p.id === change.target)) invalid()
      entry.exceptions = toggle(entry.exceptions, change.target, change.enabled !== entry.later)
    }
    save(store, state, before)
  }
  return {
    page: 'mcp',
    ...extra,
    allowed: state.allowed,
    items: [
      ...pluginServers(store),
      ...state.items.map(({ id, config, agentsOff, sharedProcess, later, exceptions, catalogId, oauth, secrets }) => ({
        catalogId,
        signIn:
          config.transport === 'http' &&
          !Object.keys(secrets ?? {}).length &&
          mcpCatalog.find((e) => e.id === catalogId)?.signIn !== 'none'
            ? { state: oauth ? ('signed-in' as const) : ('signed-out' as const) }
            : undefined,
        id,
        name: config.name,
        transport: config.transport,
        agentsOff,
        sharedProcess,
        locked: false,
        scope: {
          later,
          projects: projects.map((p) => ({ id: p.id, name: p.name, enabled: later !== exceptions.includes(p.id) })),
        },
      })),
    ],
  }
}

export function disposeMcp(store: Store) {
  forgetMcp(store)
  discard(store)
  for (const pending of checks.get(store)?.values() ?? []) pending.abort()
}
