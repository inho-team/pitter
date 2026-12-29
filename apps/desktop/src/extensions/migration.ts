import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { cp, mkdtemp, writeFile, rm, lstat } from 'node:fs/promises'
import { join, isAbsolute, basename } from 'node:path'
import { makeEntry, manifestAt, type Entry, type Profile } from './model.js'
import type { ExtensionInfo, ExtensionMenuItem } from '@pitter/protocol'

export function extensionId(key: Buffer) {
  return createHash('sha256')
    .update(key)
    .digest('hex')
    .slice(0, 32)
    .replace(/./g, (ch) => String.fromCharCode(97 + parseInt(ch, 16)))
}

function keys(root: string) {
  const dir = join(root, 'unpacked')
  const result = new Map<string, string>()
  if (!existsSync(dir)) return result
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    if (!item.isDirectory()) continue
    try {
      const key = manifestAt(join(dir, item.name)).key
      if (key) result.set(extensionId(Buffer.from(key, 'base64')), key)
    } catch {
      /* A missing folder must not hide other installations. */
    }
  }
  return result
}

type SavedMenu = Partial<ExtensionMenuItem> & { id: string | number; contexts?: string[]; visible?: boolean }
type SavedState = { contextMenus?: SavedMenu[]; openSidePanelOnActionClick?: boolean }

function restoreActions(e: Entry, state?: SavedState) {
  e.side = e.info.permissions.includes('sidePanel') && state?.openSidePanelOnActionClick === true
  if (!e.info.permissions.includes('contextMenus') || !Array.isArray(state?.contextMenus)) return
  for (const item of state.contextMenus) {
    if (!item || item.visible === false || (typeof item.id !== 'string' && typeof item.id !== 'number')) continue
    const key = String(item.id)
    const type = item.type === 'checkbox' || item.type === 'radio' || item.type === 'separator' ? item.type : 'normal'
    if (type !== 'separator' && typeof item.title !== 'string') continue
    e.menus.set(key, {
      key,
      type,
      title: item.title ?? '',
      enabled: item.enabled !== false,
      checked: item.checked === true,
      children: [],
      contexts: Array.isArray(item.contexts) ? item.contexts : ['page'],
    })
  }
}

export function legacyEntries(p: Profile, dir: string, selected: string[]) {
  const root = join(dir, 'browser-extensions')
  const installed = join(root, 'installed.json')
  if (!existsSync(installed)) return []
  const marker = join(root, 'migrated-' + p.id + '.json')
  if (existsSync(marker) && JSON.parse(readFileSync(marker, 'utf8')) !== p.partition) return []
  const entries = JSON.parse(readFileSync(installed, 'utf8')) as (ExtensionInfo & { optionsPage?: string })[]
  const state = join(root, 'profile-state.json')
  const profiles = existsSync(state)
    ? (JSON.parse(readFileSync(state, 'utf8')) as Record<string, Record<string, SavedState>>)
    : {}
  const ids = new Set([...selected, ...Object.keys(profiles[p.id] ?? {})])
  const known = keys(root)
  if (!existsSync(marker)) writeFileSync(marker, JSON.stringify(p.partition), { flag: 'wx', mode: 0o600 })
  return entries.flatMap((row) => {
    if (!ids.has(row.id) || !/^[a-p]{32}$/.test(row.id) || !['unpacked', 'webstore'].includes(row.source)) return []
    const source = row.source === 'unpacked' && isAbsolute(row.path) ? row.path : ''
    const e = makeEntry(
      row.id,
      source,
      {
        name: row.name,
        version: row.version,
        manifest_version: 3,
        permissions: row.permissions,
        options_page: row.optionsPage,
      },
      row.source,
    )
    restoreActions(e, profiles[p.id]?.[row.id])
    e.migration = { key: known.get(row.id), version: row.version }
    const sync = join(root, 'sync-storage', p.id, row.id + '.json')
    if (existsSync(sync) && !existsSync(syncFile(p, e))) saveSync(p, e, JSON.parse(readFileSync(sync, 'utf8')))
    return [e]
  })
}

// Keep Chromium's original extension origin. Only read the public key from the previous runtime.
// Take executable files from the folder the user selected, never from a generated bundle.
export async function stage(p: Profile, e: Entry) {
  const { path, id } = e.info
  if (!e.migration) return path
  if (!path || e.info.source !== 'unpacked') throw new Error('Missing original folder')
  const m = manifestAt(path)
  const key = m.key ?? e.migration.key
  if (!key || extensionId(Buffer.from(key, 'base64')) !== id || m.version !== e.migration.version)
    throw new Error('Extension changed')
  if (m.key) return path
  const existing = e.migration.copy
  if (existing && /^local-[a-zA-Z0-9]+$/.test(existing)) {
    const saved = join(p.ses.storagePath!, existing)
    if (existsSync(saved) && manifestAt(saved).key === key) return saved
  }
  const target = await mkdtemp(join(p.ses.storagePath!, 'local-'))
  try {
    await cp(path, target, {
      recursive: true,
      filter: async (file) => {
        const stat = await lstat(file)
        if (!stat.isFile() && !stat.isDirectory()) throw new Error('Unsupported file')
        return true
      },
    })
    await writeFile(join(target, 'manifest.json'), JSON.stringify({ ...m, key }))
    e.migration.copy = basename(target)
    return target
  } catch (error) {
    await rm(target, { recursive: true, force: true })
    throw error
  }
}

const syncFile = (p: Profile, e: Entry) => join(p.ses.storagePath!, 'sync-' + e.info.id + '.json')
function saveSync(p: Profile, e: Entry, data: unknown) {
  const file = syncFile(p, e)
  const text = JSON.stringify(data)
  if (Buffer.byteLength(text) > 1024 * 1024) throw new Error('Storage is full')
  writeFileSync(file + '.next', text, { mode: 0o600 })
  renameSync(file + '.next', file)
}
export function syncStorage(p: Profile, e: Entry, method: string, arg: unknown) {
  if (!e.info.permissions.includes('storage')) throw new Error('Permission denied')
  const file = syncFile(p, e)
  const data = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>) : {}
  const keys = typeof arg === 'string' ? [arg] : Array.isArray(arg) ? arg : Object.keys(arg ?? {})
  if (method === 'sync.get') {
    if (arg == null) return data
    const defaults = typeof arg === 'object' && !Array.isArray(arg) ? arg : {}
    return { ...defaults, ...Object.fromEntries(keys.filter((k) => Object.hasOwn(data, k)).map((k) => [k, data[k]])) }
  }
  if (method === 'sync.set' && arg && typeof arg === 'object') return saveSync(p, e, { ...data, ...arg })
  if (method === 'sync.clear') return saveSync(p, e, {})
  if (method === 'sync.remove') {
    for (const key of keys) delete data[key]
    return saveSync(p, e, data)
  }
  throw new Error('Unknown storage operation')
}
export async function clearSync(p: Profile, e: Entry) {
  await rm(syncFile(p, e), { force: true })
}
