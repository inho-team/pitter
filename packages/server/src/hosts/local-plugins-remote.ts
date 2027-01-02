import dns from 'node:dns/promises'
import https from 'node:https'
import { isIP } from 'node:net'
import * as z from 'zod'
import type { PluginEdit, PluginPage } from '@pitter/protocol'
import type { Store } from '../storage/store.js'
import { isPublic } from '../shared/public-address.js'
import { sha256 } from '../projects/git-contents.js'
import { invalid } from './settings-error.js'

export type PluginTransport = {
  get: (url: string, limit: number) => Promise<Buffer | null>
  resolve: (host: string) => Promise<{ address: string; family: number }[]>
}
async function addresses(transport: PluginTransport, host: string) {
  const found = await transport.resolve(host).catch(invalid)
  if (!found.length || !found.every((a) => isPublic(a.address))) invalid()
  return found
}
export const github: PluginTransport = {
  resolve: (host) => dns.lookup(host, { all: true }),
  async get(url, limit) {
    const signal = AbortSignal.timeout(15000)
    const found = await addresses(github, new URL(url).hostname)
    const options: https.RequestOptions = {
      agent: false,
      signal,
      headers: {
        'User-Agent': 'Pitter',
        Accept: url.startsWith('https://api.github.com/') ? 'application/vnd.github.sha' : '*/*',
      },
      lookup: (_, options, done) => (options.all ? done(null, found) : done(null, found[0]!.address, found[0]!.family)),
    }
    return new Promise<Buffer | null>((resolve, reject) => {
      const request = https.get(url, options, (response) => {
        if (response.statusCode !== 200) {
          response.destroy()
          if (response.statusCode === 404) resolve(null)
          else reject(Error())
          return
        }
        const chunks: Buffer[] = []
        let size = 0
        response.on('error', reject)
        response.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size > limit) response.destroy(Error())
          else chunks.push(chunk)
        })
        response.on('end', () => resolve(Buffer.concat(chunks)))
      })
      request.on('error', reject)
    })
  },
}

export async function checkEndpoint(transport: PluginTransport, url: URL) {
  const host = url.hostname
  if (
    url.port ||
    isIP(host) ||
    !z.hostname().safeParse(host).success ||
    !host.includes('.') ||
    /\.(localhost|local|internal|home|lan|arpa)$/i.test(host)
  )
    invalid()
  await addresses(transport, host)
}

const commit = z.string().regex(/^[a-f0-9]{40}$/)
const label = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u)
const catalogFormat = z.object({
  catalogVersion: z.literal(2).optional(),
  name: label,
  owner: label,
  plugins: z
    .array(
      z.object({
        id: label,
        source: z.object({ kind: z.literal('git'), url: z.string(), ref: z.string() }),
        releases: z
          .array(z.object({ version: label, commit, contentHash: z.string().regex(/^[a-f0-9]{64}$/) }))
          .min(1)
          .optional(),
      }),
    )
    .max(2048),
})
type Catalog = {
  page: PluginPage['catalogs'][number]
  entries: z.infer<typeof catalogFormat>['plugins']
  revision: string
}
type Install = Extract<PluginEdit, { kind: 'pluginInstall' }>['source']
type Remote = Exclude<Install, { kind: 'local-path' }>
type CatalogChange = Extract<PluginEdit, { kind: 'pluginCatalogAdd' | 'pluginCatalogRemove' }>
const catalogKey = 'localPlugins.catalogs'
const official = 'inho-team/pitter-releases'
/** The official catalog was here before. This repository may become private, so a catalog added from it moves along. */
const formerOfficial = 'inho-team/pitter'
const catalogId = (repo: string, ref: string) => sha256(JSON.stringify([repo, ref]))
const repositoryUrl = (repo: string) => 'https://github.com/' + repo
function catalogs(store: Store): Catalog[] {
  const saved = store.getSetting<Catalog[]>(catalogKey, [])
  const main = (repo: string) => saved.find((c) => c.page.url === repositoryUrl(repo) && c.page.ref === 'main')
  const current = main(official)
  const former = main(formerOfficial)
  // Earlier versions could save both addresses, and did not mark the current one as official.
  const kept = current ?? former
  return saved
    .filter((c) => c === kept || c !== former)
    .map((c) =>
      c === kept
        ? { ...c, page: { ...c.page, id: catalogId(official, 'main'), url: repositoryUrl(official), official: true } }
        : c,
    )
}
export function catalogPage(store: Store) {
  return catalogs(store).map((c) => c.page)
}

function repository(input: string) {
  const match =
    /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)?([a-z0-9-]{1,39})\/([a-z0-9_.-]{1,100}?)(?:\.git)?\/?$/i.exec(
      input,
    )
  if (!match || /^\.+$/.test(match[2]!)) invalid()
  return (match[1] + '/' + match[2]).toLowerCase()
}
async function read(transport: PluginTransport, url: string, limit: number) {
  const data = await transport.get(url, limit).catch(invalid)
  if (data === null) return null
  if (data.length > limit || !data.length) invalid()
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data)
  } catch {
    invalid()
  }
}
async function pin(transport: PluginTransport, repo: string, ref: string) {
  if (commit.safeParse(ref).success) return ref
  if (ref.length > 256 || ref.includes('..') || !ref.split('/').every((part) => /^[a-z0-9_][a-z0-9_.-]*$/i.test(part)))
    invalid()
  const sha = await read(transport, 'https://api.github.com/repos/' + repo + '/commits/' + encodeURIComponent(ref), 128)
  const result = commit.safeParse(sha?.trim())
  if (!result.success) invalid()
  return result.data
}
const raw = (repo: string, sha: string) => 'https://raw.githubusercontent.com/' + repo + '/' + sha + '/'
async function fetchCatalog(transport: PluginTransport, repo: string, ref: string) {
  const revision = await pin(transport, repo, ref)
  const get = (name: string) => read(transport, raw(repo, revision) + name, 4 << 20)
  const data = (await get('pitter-catalog.json')) ?? (await get('pitter-marketplace.json'))
  if (!data) invalid()
  try {
    const { plugins: entries, name, owner, catalogVersion } = catalogFormat.parse(JSON.parse(data))
    if (
      new Set(entries.map((e) => e.id)).size !== entries.length ||
      (catalogVersion === 2 && entries.some((e) => !e.releases))
    )
      invalid()
    for (const entry of entries) {
      repository(entry.source.url)
      if (entry.source.ref.length > 256 || /[^a-zA-Z0-9_./-]/.test(entry.source.ref)) invalid()
    }
    return { entries, name, owner, revision }
  } catch {
    invalid()
  }
}
export async function changeCatalog(store: Store, transport: PluginTransport, edit: CatalogChange) {
  if (edit.kind === 'pluginCatalogRemove') {
    const before = catalogs(store)
    const after = before.filter((c) => c.page.id !== edit.id)
    if (before.length === after.length) invalid()
    store.setSetting(catalogKey, after)
    return
  }
  const ref = edit.ref ?? 'main'
  const named = repository(edit.input)
  const repo = named === formerOfficial && ref === 'main' ? official : named
  const id = catalogId(repo, ref)
  const data = await fetchCatalog(transport, repo, ref)
  const next = catalogs(store).filter((c) => c.page.id !== id)
  if (next.length >= 32) invalid()
  next.push({
    entries: data.entries,
    revision: data.revision,
    page: {
      name: data.name,
      owner: data.owner,
      id,
      url: repositoryUrl(repo),
      ref,
      official: repo === official && ref === 'main',
      stale: false,
      fetchedAt: Date.now(),
    },
  })
  store.setSetting(catalogKey, next)
}
export async function remoteSource(store: Store, transport: PluginTransport, source: Remote) {
  if (source.kind === 'git') {
    const folder = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/tree\/([a-f0-9]{40})\/([a-zA-Z0-9._/-]{1,1024})$/.exec(
      source.input,
    )
    if (folder) {
      const path = folder[3]!
      if (path.split('/').some((part) => !part || /^\.+$/.test(part))) invalid()
      return { repo: repository(folder[1]!), sha: folder[2]!, path }
    }
    const [input, ref = 'HEAD', ...extra] = source.input.split('#')
    if (extra.length) invalid()
    const repo = repository(input!)
    return { repo, sha: await pin(transport, repo, ref) }
  }
  const matches = catalogs(store).filter(
    (c) => (!source.catalog || source.catalog === c.page.id) && c.entries.some((e) => e.id === source.pluginKey),
  )
  if (matches.length !== 1) invalid()
  const catalog = matches[0]!
  const entry = catalog.entries.find((e) => e.id === source.pluginKey)!
  const repo = repository(entry.source.url)
  const release = entry.releases?.[0]
  return {
    repo,
    sha: release?.commit ?? (await pin(transport, repo, entry.source.ref)),
    catalogId: catalog.page.id,
    revision: catalog.revision,
    id: entry.id,
    version: release?.version,
    hash: release?.contentHash,
  }
}
export type RemoteSource = Awaited<ReturnType<typeof remoteSource>>
export async function remoteManifest(transport: PluginTransport, source: RemoteSource) {
  const text = await read(
    transport,
    raw(source.repo, source.sha) + (source.path ? source.path + '/' : '') + 'pitter-plugin.json',
    65536,
  )
  if (!text) invalid()
  return text
}
export function checkCatalog(store: Store, source: RemoteSource) {
  if (
    source.catalogId &&
    !catalogs(store).some((c) => c.page.id === source.catalogId && c.revision === source.revision)
  )
    invalid()
}
