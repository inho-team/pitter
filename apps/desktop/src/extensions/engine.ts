import { legacyEntries, clearSync, stage } from './migration.js'
import { webStore } from './store.js'
import { session, type WebContents } from 'electron'
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import type { ExtensionInfo, ExtensionReply } from '@pitter/protocol'
import type { EngineAct, ExtensionEngine, ExtensionHost, ExtensionLists } from './types.js'
import { manifestAt, makeEntry, localUrl, blocked, rulesFor, type Profile, type Entry } from './model.js'
import { actions } from './actions.js'
import { bridge } from './bridge.js'
import { tabList } from './tabs.js'
import { discover, importItems } from './import.js'

const fail = { ok: false, why: 'other' } as const
const result = (did: boolean) => (did ? ({ ok: true } as const) : fail)
function file(p: Profile) {
  return join(p.ses.storagePath!, 'pitter-extensions.json')
}
function save(p: Profile) {
  const data = [...p.entries.values()].map((e) => ({
    info: e.info,
    migration: e.migration,
    manifest: e.manifest,
    menus: [...e.menus],
    side: e.side,
  }))
  writeFileSync(file(p) + '.next', JSON.stringify(data), { mode: 0o600 })
  renameSync(file(p) + '.next', file(p))
}
async function load(p: Profile, e: Entry) {
  const path = await stage(p, e)
  const m = manifestAt(path)
  if (m.permissions?.some((key) => ['nativeMessaging', 'debugger', 'proxy', 'webRequestBlocking'].includes(key)))
    throw new Error('Unsupported permission')
  e.manifest = m
  e.rules = rulesFor(e, path)
  const ext = await p.ses.extensions.loadExtension(path, { allowFileAccess: false })
  if (e.info.id && ext.id !== e.info.id) {
    p.ses.extensions.removeExtension(ext.id)
    throw new Error('Extension changed')
  }
  e.info = {
    ...makeEntry(ext.id, path, m, e.info.source).info,
    path: e.info.path,
    name: ext.name,
    version: ext.version,
    enabled: true,
  }
  const previous = p.entries.get(ext.id)
  if (previous?.migration && previous !== e && previous.info.source === 'webstore' && e.info.source === 'webstore') {
    e.side = previous.side
    e.menus = new Map(previous.menus)
  }
  if (!e.info.permissions.includes('sidePanel')) e.side = false
  if (!e.info.permissions.includes('contextMenus')) e.menus.clear()
  p.entries.set(ext.id, e)
}
async function restore(p: Profile, host: ExtensionHost) {
  const enabled = host.ids('enabled', p.id)
  if (!existsSync(file(p))) {
    for (const e of legacyEntries(p, host.dir, [...enabled, ...host.ids('pinned', p.id)])) p.entries.set(e.info.id, e)
  } else {
    const data = JSON.parse(readFileSync(file(p), 'utf8')) as Array<
      Pick<Entry, 'info' | 'manifest' | 'migration'> & {
        side?: boolean
        menus: Array<[string, ReturnType<Entry['menus']['get']>]>
      }
    >
    const pending = data.filter((x) => x.migration && x.side === undefined)
    const legacy = pending.length
      ? legacyEntries(
          p,
          host.dir,
          pending.map((x) => x.info.id),
        )
      : []
    for (const { info, manifest, menus, migration, side } of data) {
      const entry = makeEntry(info.id, info.path, manifest, info.source)
      entry.migration = migration
      const previous = migration && side === undefined ? legacy.find((e) => e.info.id === info.id) : undefined
      entry.side = side ?? previous?.side ?? false
      if (previous && !menus.length) entry.menus = previous.menus
      for (const [key, item] of menus) if (item) entry.menus.set(key, item)
      p.entries.set(info.id, entry)
    }
  }
  for (const entry of p.entries.values()) {
    if (entry.migration && entry.info.source === 'webstore') {
      entry.info.loadError =
        'Turn on this extension to review its permissions and restore it from the Chrome Web Store.'
      continue
    }
    if (enabled.includes(entry.info.id))
      await load(p, entry).catch(() => {
        entry.info.loadError = 'Could not load this extension. Check its folder and try again.'
      })
  }
}
export function createEngine(host: ExtensionHost): ExtensionEngine {
  const profiles = new Map<string, Profile>()
  const detachers = new Map<Profile, () => void>()
  const bySession = (s: Electron.Session) => [...profiles.values()].find((p) => p.ses === s)
  const tabs = tabList(host)
  const ui = actions(host, tabs, bySession)
  const ipc = bridge(host, tabs, ui, bySession, save)
  async function get(id: string) {
    const profile = host.profiles().find((x) => x.id === id)
    if (!profile) throw new Error('Unknown profile')
    let p = profiles.get(id)
    if (!p) {
      const ses = session.fromPartition(profile.partition)
      p = { ...profile, ses, entries: new Map(), ready: Promise.resolve() }
      profiles.set(id, p)
      detachers.set(p, ipc.attach(ses))
      p.ready = restore(p, host)
    }
    await p.ready
    if (profiles.get(id) !== p) throw new Error('Profile closed')
    return p
  }
  function change(p: Profile, list: ExtensionLists, id: string, on: boolean) {
    const ids = new Set(host.ids(list, p.id))
    if (on) ids.add(id)
    else ids.delete(id)
    host.change(list, (all) => ({ ...all, [p.id]: [...ids] }))
    save(p)
    host.window()?.webContents.send('browserExtensions:changed')
    host.window()?.webContents.send('browserExtensions:toolbarChanged', { profileId: p.id })
  }
  function unload(p: Profile, e: Entry) {
    const id = e.info.id
    ui.close((profile, _, ext) => profile === p && id === ext)
    if (e.info.enabled) p.ses.extensions.removeExtension(id)
    e.info.enabled = false
    e.buttons.clear()
  }
  async function install(p: Profile, path: string, source: ExtensionInfo['source']) {
    if ([...p.entries.values()].some((e) => e.info.path === path)) return { ok: false, why: 'already' } as const
    const e = makeEntry('', path, manifestAt(path), source)
    e.installing = true
    await load(p, e)
    change(p, 'enabled', e.info.id, true)

    return { ok: true, name: e.info.name } as const
  }
  const store = webStore(install, (p) => profiles.get(p.id) === p)
  async function manage(p: Profile, a: Extract<EngineAct, { profile: string; id: string }>) {
    const entry = p.entries.get(a.id)
    if (!entry) return a.do === 'menu' ? null : fail
    if (a.do === 'menu') return ui.menu(p, a.page ?? '', a.id)
    if (a.do === 'options') {
      const path = entry.manifest.options_page ?? entry.manifest.options_ui?.page
      if (!entry.info.enabled || !path) return fail
      host.openTab({ profile: p.id, url: localUrl(a.id, path), active: true })
    } else if (a.do === 'pin') change(p, 'pinned', a.id, a.on)
    else if (a.do === 'remove') {
      unload(p, entry)
      p.entries.delete(a.id)
      change(p, 'enabled', a.id, false)
      change(p, 'pinned', a.id, false)
      await clearSync(p, entry)
      await p.ses.clearStorageData({ origin: localUrl(a.id, '/') })
    } else if (a.do === 'enable' || a.do === 'reload') {
      const on = a.do === 'reload' ? entry.info.enabled : a.on
      if (entry.info.enabled) unload(p, entry)
      if (a.do === 'reload' && entry.migration) delete entry.migration.copy
      if (on) await load(p, entry)
      change(p, 'enabled', a.id, on)
    } else return fail
    return { ok: true } as const
  }
  async function run(a: EngineAct, screen: WebContents): Promise<ExtensionReply> {
    switch (a.do) {
      case 'bar':
        return ui.bar(a.page)
      case 'press':
        return result(await ui.press(a))
      case 'menuClick':
        return result(ui.menuClick({ extensionId: a.id, key: a.key, token: a.token }))
      case 'panels':
        return [...ui.panels.values()].map((x) => x.panel)
      case 'panelShown':
        return result(ui.panels.get(a.panel)?.panel.workspaceId === a.page)
      case 'panelClose': {
        const ok = ui.panels.delete(a.panel)
        ui.tell()
        return result(ok)
      }
      case 'folder':
        return install(await get(a.profile), a.path, 'unpacked')
      case 'import': {
        const rows = await discover(host.home, a.source, a.from)
        if (!rows.some((x) => !x.reason))
          return importItems(
            rows,
            () => false,
            async () => false,
          )
        const p = await get(a.profile)
        return importItems(
          rows,
          (id) => p.entries.has(id),
          async (id) => (await store.add(p, id, screen)).ok,
        )
      }
      case 'enable':
      case 'review': {
        const p = await get(a.profile)
        const entry = p.entries.get(a.id)
        if ((a.do === 'review' || a.on) && entry?.migration && entry.info.source === 'webstore')
          return store.add(p, a.id, screen)
        return manage(p, a)
      }
      case 'store':
        return store.add(await get(a.profile), a.input, screen)
      case 'answer':
        return result(store.answer(screen, a.requestId, a.ok))
      default:
        return manage(await get(a.profile), a)
    }
  }
  async function drop({ id }: { id: string }) {
    const p = profiles.get(id)
    if (!p) return
    await p.ready
    for (const e of p.entries.values()) unload(p, e)
    detachers.get(p)?.()
    detachers.delete(p)
    profiles.delete(id)
  }
  return {
    start: ipc.start,
    window: () => {},
    opened: () => {},
    attached: () => {},
    napped: () => {},
    tabsChanged: () => {},
    active: tabs.activate,
    closed: (_, id) => {
      tabs.closed(id)
      ui.close((_, page) => page === id)
    },
    list: async (id) => [...(await get(id)).entries.values()].map((e) => e.info),
    act: async (a, screen) => run(a, screen).catch(() => (a.do === 'menu' ? null : fail)),
    importable: async (source, from) => (await discover(host.home, source, from)).some((x) => !x.reason),
    ready: async (partition) => {
      const p = host.profiles().find((x) => x.partition === partition)
      if (p) await get(p.id)
    },
    request: (s, d, done) => {
      const p = bySession(s)
      done({ cancel: p ? blocked(p, d) : false })
    },
    headers: (_s, _d, h) => h,
    pageMenu: ui.pageMenu,
    menuClick: ui.menuClick,
    panel: ui.panel,
    drop,
    installed: (id) =>
      [...(profiles.get(id)?.entries.values() ?? [])].filter((e) => e.info.enabled).map((e) => e.info.id),
    close: async () => {
      store.close()
      for (const p of profiles.values()) {
        await p.ready
        save(p)
        await drop(p)
      }
      ipc.close()
    },
  }
}
