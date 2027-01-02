import { randomUUID } from 'node:crypto'
import * as z from 'zod'
import type { PluginPage, PluginEdit, ToolData } from '@pitter/protocol'
import { readBytes } from '../projects/local-files-path.js'
import { sha256 } from '../projects/git-contents.js'
import type { LocalProjects } from '../projects/local-projects.js'
import { savedOr } from '../storage/settings.js'
import type { Store } from '../storage/store.js'
import {
  catalogPage,
  changeCatalog,
  checkCatalog,
  checkEndpoint,
  github,
  remoteManifest,
  remoteSource,
  type PluginTransport,
  type RemoteSource,
} from './local-plugins-remote.js'
import { invalid } from './settings-error.js'

const text = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[^\p{Cc}]+$/u)
const manifest = z.strictObject({
  id: text.regex(/^[a-z0-9-]+\.[a-z0-9-]+$/),
  name: text,
  publisher: text,
  version: text,
  mcpServers: z.record(text, z.strictObject({ url: z.url({ protocol: /^https$/ }).max(2048) })),
})
type Plugin = z.infer<typeof manifest> & { enabled: boolean; source?: string }
type State = { enabled: boolean; installed: Plugin[] }
const key = 'localPlugins'
const pendingKey = 'localPlugins.pending'
type Origin = { path: string } | { remote: RemoteSource }
type Pending = Origin & { token: string; hash: string; expires: number }
// Only a saved true turns on the system or a plugin.
function read(store: Store): State {
  const off: State = { enabled: false, installed: [] }
  const saved = savedOr<Partial<State> | null>(store, key, off, off)
  const installed = Array.isArray(saved?.installed) ? saved.installed : []
  return { enabled: saved?.enabled === true, installed: installed.map((p) => ({ ...p, enabled: p.enabled === true })) }
}
function page(store: Store): PluginPage {
  const state = read(store)
  return {
    page: 'plugins',
    enabled: state.enabled,
    catalogs: catalogPage(store),
    items: state.installed.map(({ id, name, publisher, version, enabled, source }) => ({
      id,
      name,
      publisher,
      version,
      ...(source ? { source } : {}),
      status: enabled ? 'enabled' : 'disabled',
      locked: false,
      rights: ['mcp'],
      reviewable: false,
      removable: true,
      restartable: false,
      updatable: false,
    })),
  }
}
// A local plugin is a declarative set of HTTPS endpoints. Never load executable code from a project.
async function localManifest(projects: LocalProjects, path: string) {
  const root = (await projects.list()).worktrees.find((w) => w.path === path)
  if (!root) invalid()
  const file = readBytes(await projects.root(root.id), { path: 'pitter-plugin.json', offset: 0, length: 65536 })
  if (!file || file.size !== file.bytes.length) invalid()
  return file.bytes.toString()
}
function checkRelease(remote: RemoteSource | undefined, plugin: z.infer<typeof manifest>, hash: string) {
  if (
    remote &&
    ((remote.hash && remote.hash !== hash) ||
      (remote.id && remote.id !== plugin.id) ||
      (remote.version && remote.version !== plugin.version))
  )
    invalid()
}
function sourceUrl(remote?: RemoteSource) {
  return remote
    ? 'https://github.com/' + remote.repo + '/tree/' + remote.sha + (remote.path ? '/' + remote.path : '')
    : undefined
}
async function load(projects: LocalProjects, origin: Origin, transport: PluginTransport, expectedHash?: string) {
  const remote = 'remote' in origin ? origin.remote : undefined
  const body =
    'path' in origin ? await localManifest(projects, origin.path) : await remoteManifest(transport, origin.remote)
  const hash = sha256(body)
  if (expectedHash !== undefined && hash !== expectedHash) invalid()
  let raw: unknown
  try {
    raw = JSON.parse(body)
  } catch {
    invalid()
  }
  const result = manifest.safeParse(raw)
  if (!result.success) invalid()
  checkRelease(remote, result.data, hash)
  const endpoints = Object.entries(result.data.mcpServers)
  if (!endpoints.length || endpoints.length > 64) invalid()
  for (const [name, { url }] of endpoints) {
    const u = new URL(url)
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name) || u.username || u.password || u.search || u.hash) invalid()
  }
  const details = endpoints.map(([name, { url }]) => name + ' · ' + url)
  const source = sourceUrl(remote)
  if (source) {
    if (
      /[\p{Cf}]/u.test(JSON.stringify(result.data)) ||
      new Set(endpoints.map(([name]) => name.toLowerCase())).size !== endpoints.length
    )
      invalid()
    await Promise.all(
      endpoints.map(([, { url }]) => {
        const endpoint = new URL(url)
        if (endpoint.href !== url && endpoint.href !== url + '/') invalid()
        return checkEndpoint(transport, endpoint)
      }),
    )
    details.unshift(source, result.data.id + ' · ' + result.data.version, 'SHA-256 · ' + hash)
  }
  return {
    plugin: { ...result.data, ...(source ? { source } : {}) },
    hash,
    details,
  }
}
export function activePluginEndpoints(store: Store) {
  const state = read(store)
  if (!state.enabled) return []
  return state.installed
    .filter((p) => p.enabled)
    .flatMap((p) =>
      Object.entries(p.mcpServers).map(([name, { url }]) => ({
        id: sha256(JSON.stringify([p.id, name])),
        name,
        url,
      })),
    )
}
export function pluginServers(store: Store): Extract<ToolData, { page: 'mcp' }>['items'] {
  return activePluginEndpoints(store).map(({ id, name }) => ({
    id,
    name,
    transport: 'http',
    locked: true,
    plugin: true,
    scope: null,
    agentsOff: [],
    sharedProcess: false,
  }))
}
export async function plugins(
  store: Store,
  projects: LocalProjects,
  edit?: PluginEdit,
  transport: PluginTransport = github,
): Promise<PluginPage> {
  if (!edit || edit.kind === 'pluginRefresh') return page(store)
  if (edit.kind === 'pluginCatalogAdd' || edit.kind === 'pluginCatalogRemove') {
    await changeCatalog(store, transport, edit)
    return page(store)
  }
  if (edit.kind === 'pluginInstall') {
    const origin: Origin =
      edit.source.kind === 'local-path'
        ? { path: edit.source.path }
        : { remote: await remoteSource(store, transport, edit.source) }
    const { plugin, hash, details } = await load(projects, origin, transport)
    if ('remote' in origin) checkCatalog(store, origin.remote)
    const token = randomUUID()
    store.setSetting(pendingKey, { ...origin, hash, token, expires: Date.now() + 300000 } satisfies Pending)
    return { ...page(store), review: { token, title: plugin.name, why: plugin.publisher, details, stale: false } }
  }
  if (edit.kind === 'pluginApprove' || edit.kind === 'pluginCancel')
    return finishReview(store, projects, transport, edit)
  const state = read(store)
  if (edit.kind === 'pluginSystem') state.enabled = edit.enabled
  else if (edit.kind === 'plugin' || edit.kind === 'pluginAction') {
    const item = state.installed.find((p) => p.id === edit.id && p.version === edit.version)
    if (!item) invalid()
    if (edit.kind === 'plugin') item.enabled = edit.enabled
    else if (edit.action === 'remove') state.installed = state.installed.filter((p) => p !== item)
    else invalid()
  } else invalid()
  store.setSetting(key, state)
  return page(store)
}

async function finishReview(
  store: Store,
  projects: LocalProjects,
  transport: PluginTransport,
  edit: Extract<PluginEdit, { kind: 'pluginApprove' | 'pluginCancel' }>,
) {
  const pending = store.getSetting<Pending | null>(pendingKey, null)
  if (!pending || pending.token !== edit.token || pending.expires < Date.now()) invalid()
  store.setSetting(pendingKey, null)
  if (edit.kind === 'pluginCancel') return page(store)
  const { plugin } = await load(projects, pending, transport, pending.hash)
  if ('remote' in pending) checkCatalog(store, pending.remote)
  const state = read(store)
  if (pending.expires <= Date.now() || state.installed.some((p) => p.id === plugin.id)) invalid()
  state.installed.push({ ...plugin, enabled: true })
  store.setSetting(key, state)
  return page(store)
}
