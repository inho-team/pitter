import { readFileSync, realpathSync } from 'node:fs'
import { join, relative, isAbsolute } from 'node:path'
import type { ExtensionInfo, ExtensionButton, ExtensionMenuItem } from '@pitter/protocol'
import type { Session } from 'electron'
import type { ExtensionProfile } from './types.js'

export type Manifest = {
  key?: string
  manifest_version: number
  name: string
  version: string
  permissions?: string[]
  host_permissions?: string[]
  content_scripts?: { matches: string[] }[]
  options_page?: string
  options_ui?: { page: string }
  action?: { default_title?: string; default_popup?: string }
  side_panel?: { default_path: string }
  icons?: Record<string, string>
  declarative_net_request?: { rule_resources: Array<{ enabled: boolean; path: string }> }
}
export type Entry = {
  info: ExtensionInfo
  manifest: Manifest
  rules: Rule[]
  buttons: Map<number, Partial<ExtensionButton> & { popup?: string }>
  menus: Map<string, ExtensionMenuItem & { contexts: string[] }>
  migration?: { key?: string; version: string; copy?: string }
  installing?: boolean
  side: boolean
}
export type Profile = ExtensionProfile & { ses: Session; entries: Map<string, Entry>; ready: Promise<void> }
export function resource(dir: string, file: string) {
  const path = realpathSync(join(dir, file))
  const part = relative(realpathSync(dir), path)
  if (part.startsWith('..') || isAbsolute(part)) throw new Error('Invalid path')
  return readFileSync(path)
}
export function manifestAt(dir: string): Manifest {
  const m = JSON.parse(resource(dir, 'manifest.json').toString()) as Manifest
  if (m.manifest_version !== 3 || !m.name || !m.version) throw new Error('Invalid extension')
  return m
}
export function localUrl(id: string, path: string) {
  const url = new URL(path, 'chrome-extension://' + id + '/')
  if (url.protocol !== 'chrome-extension:' || url.host !== id) throw new Error('Invalid extension page')
  return url.href
}
export function makeEntry(id: string, path: string, m: Manifest, source: ExtensionInfo['source']): Entry {
  let iconDataUrl = null
  const icon = m.icons && Object.values(m.icons).at(-1)
  if (icon) {
    try {
      const bytes = resource(path, icon)
      if (bytes.length < 512000) iconDataUrl = 'data:image/png;base64,' + bytes.toString('base64')
    } catch {
      /* optional icon */
    }
  }
  const info: ExtensionInfo = {
    id,
    name: m.name,
    version: m.version,
    path,
    source,
    permissions: m.permissions ?? [],
    enabled: false,
    iconDataUrl,
    hasOptionsPage: !!(m.options_page || m.options_ui?.page),
    loadError: null,
    heldUpdateVersion: null,
  }
  return { info, manifest: m, buttons: new Map(), menus: new Map(), side: false, rules: [] }
}
type Rule = {
  action: { type: string }
  condition: {
    urlFilter?: string
    resourceTypes?: string[]
    excludedResourceTypes?: string[]
    requestDomains?: string[]
  }
}
function blockRule(rule: Rule) {
  const c = rule.condition
  if (rule.action.type !== 'block' || typeof c.urlFilter !== 'string' || !c.urlFilter) return false
  if (!/^[^|*^]+$|^\|\|[a-zA-Z0-9.-]+\^?$/.test(c.urlFilter)) return false
  return Object.keys(c).every(
    (key) =>
      key === 'urlFilter' ||
      (['resourceTypes', 'excludedResourceTypes', 'requestDomains'].includes(key) &&
        Array.isArray(c[key as keyof typeof c])),
  )
}
export function rulesFor(e: Entry, path: string) {
  if (
    !e.manifest.permissions?.some((p) => p === 'declarativeNetRequest' || p === 'declarativeNetRequestWithHostAccess')
  )
    return []
  const rules = (e.manifest.declarative_net_request?.rule_resources ?? []).flatMap((r) =>
    r.enabled ? (JSON.parse(resource(path, r.path).toString()) as Rule[]) : [],
  )
  if (!rules.every(blockRule)) throw new Error('Unsupported request rule')
  return rules
}
export function permits(m: Manifest, address: string) {
  const url = URL.parse(address)
  if (!url || !['http:', 'https:'].includes(url.protocol)) return false
  return (
    m.host_permissions?.some((p) => {
      if (p === '<all_urls>') return true
      const match = /^(https?|\*):\/\/([^/]+)\//.exec(p)
      if (!match || (match[1] !== '*' && match[1] + ':' !== url.protocol)) return false
      const host = match[2]!
      return (
        host === '*' ||
        host === url.hostname ||
        (host.startsWith('*.') && (url.hostname === host.slice(2) || url.hostname.endsWith(host.slice(1))))
      )
    }) ?? false
  )
}
export function blocked(p: Profile, d: Electron.OnBeforeRequestListenerDetails) {
  if (d.webContents && d.webContents.session !== p.ses) return true
  const url = URL.parse(d.url)
  if (!url) return true
  const type = d.resourceType.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase()).replace('xhr', 'xmlhttprequest')
  return [...p.entries.values()].some(
    (e) =>
      e.info.enabled &&
      permits(e.manifest, d.url) &&
      e.rules.some(({ action, condition: c }) => {
        if (action.type !== 'block' || !c.urlFilter || c.excludedResourceTypes?.includes(type)) return false
        if (c.resourceTypes && !c.resourceTypes.includes(type)) return false
        if (
          c.requestDomains &&
          !c.requestDomains.some((domain) => domain === url.hostname || url.hostname.endsWith('.' + domain))
        )
          return false
        if (c.urlFilter.startsWith('||')) {
          const host = c.urlFilter.slice(2).replace(/\^$/, '')
          return url.hostname === host || url.hostname.endsWith('.' + host)
        }
        return d.url.toLowerCase().includes(c.urlFilter.toLowerCase())
      }),
  )
}
