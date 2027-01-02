import type { Translate } from '../i18n/tables.js'
import { usePitterSettings } from './SettingsProvider.js'
import { mcpCatalog } from '@pitter/core-runtime/mcp-catalog'
import { encodingKeywords } from './diff-encoding.js'
import { actions, actionLabel, localOnly } from './bindings.js'
import { hostPreferenceKeys, type PreferenceKey } from '@pitter/protocol'
import { visiblePreference, preferenceGroups, type PreferencePage } from './preference-groups.js'
import { useCoarsePointer } from '../mobile/layout.js'
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react'
import { useSearchTranslation } from './use-search-translation.js'
import { useI18n } from '../i18n/index.js'
import { SearchIcon } from '../theme/icons.js'

import { pages, groups, type SettingsSection } from './settings-pages.js'
export type { SettingsSection } from './settings-pages.js'
export function SettingsNav({
  section,
  onSection,
  local,
}: {
  section: SettingsSection
  onSection(s: SettingsSection, target?: string): void
  local: boolean
}) {
  const touch = useCoarsePointer()
  const { settings } = usePitterSettings()
  const { t, lang } = useI18n()
  const input = useSearchInput()
  const links = useRef<HTMLDivElement>(null)
  // Filtering can remove the previous Tab stop, including after a translation loads.
  useLayoutEffect(() => {
    if (links.current) setTabStop(links.current)
  })
  const [query, setQuery] = useState('')
  const other = useSearchTranslation(lang, query)
  const q = fold(query)
  const results = searchSettings(local, settings, q, t, other)
  // Enter may arrive before a bilingual search has its first result.
  const pending = useRef<string | undefined>(undefined)
  const first = results[0]?.rows[0]
  useEffect(() => {
    if (pending.current === query && first && document.activeElement === input.current) {
      pending.current = undefined
      pick(first.id, first.target)
    }
  })
  function pick(id: SettingsSection, target?: string) {
    setQuery('')
    onSection(id, target)
  }
  return (
    <>
      <label className="settings-search field-box">
        <SearchIcon size={15} />
        <input
          ref={input}
          type="search"
          autoFocus={!touch}
          aria-label={t('settings.search')}
          placeholder={t('settings.search')}
          value={query}
          onChange={(e) => {
            pending.current = undefined
            setQuery(e.target.value)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) {
              e.stopPropagation()
              return
            }
            if (e.key === 'Escape' && query) {
              e.preventDefault()
              setQuery('')
            }
            if (e.key === 'Enter' && q) {
              e.preventDefault()
              if (first) pick(first.id, first.target)
              else pending.current = query
            }
          }}
        />
      </label>
      <div
        className="settings-links"
        ref={links}
        onKeyDown={moveFocus}
        onFocus={(event) => setTabStop(event.currentTarget, event.target)}
      >
        {!results.length && <p role="status">{t('settings.empty')}</p>}
        {results.map(({ name, rows }) => (
          <Cluster
            key={name + (q ? '-search' : '')}
            title={t(`settings.${name}`)}
            closed={!q && rarelyOpened.has(name)}
            active={rows.some((row) => row.id === section)}
            onClose={() => links.current && setTabStop(links.current)}
          >
            {rows.map(({ id, match, target }) => {
              const Icon = pages[id].icon
              const title = t(`settings.${id}`)
              return (
                <button
                  key={target ?? id}
                  tabIndex={-1}
                  aria-current={section === id ? 'page' : undefined}
                  onClick={() => pick(id, target)}
                >
                  <Icon size={16} strokeWidth={1.8} aria-hidden="true" />
                  <span>
                    {title}
                    {match !== title && <small>{match}</small>}
                  </span>
                </button>
              )
            })}
          </Cluster>
        ))}
      </div>
    </>
  )
}

/** One group of pages. It opens with the page inside it, and then stays as the person left it. */
function Cluster(p: { title: string; closed: boolean; active: boolean; onClose(): void; children: ReactNode }) {
  const [open, setOpen] = useState(!p.closed || p.active)
  const [active, setActive] = useState(p.active)
  if (active !== p.active) {
    setActive(p.active)
    if (p.active) setOpen(true)
  }
  return (
    <details
      open={open}
      className="settings-cluster"
      onToggle={(event) => {
        setOpen(event.currentTarget.open)
        if (!event.currentTarget.open) p.onClose()
      }}
    >
      <summary tabIndex={-1} className="settings-group">
        {p.title}
      </summary>
      {p.children}
    </details>
  )
}

function visibleLinks(root: HTMLElement) {
  return [...root.querySelectorAll<HTMLElement>('summary, details[open] > button')]
}

function setTabStop(root: HTMLElement, focused?: HTMLElement) {
  const items = visibleLinks(root)
  const stop =
    focused ??
    items.find((item) => item.tabIndex === 0) ??
    items.find((item) => item.hasAttribute('aria-current')) ??
    items[0]
  for (const item of root.querySelectorAll<HTMLElement>('[tabindex="0"]')) {
    if (item !== stop) item.tabIndex = -1
  }
  if (stop && stop.tabIndex !== 0) stop.tabIndex = 0
}

function moveFocus(event: ReactKeyboardEvent<HTMLDivElement>) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const items = visibleLinks(event.currentTarget)
  const index = items.findIndex((item) => item === event.target)
  if (index < 0) return
  let next
  switch (event.key) {
    case 'Home':
      next = items[0]
      break
    case 'End':
      next = items.at(-1)
      break
    case 'ArrowUp':
      next = items.at(index - 1)
      break
    case 'ArrowDown':
      next = items[(index + 1) % items.length]
      break
    default:
      return
  }
  event.preventDefault()
  next?.focus()
}

function useSearchInput() {
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const search = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.shiftKey ||
        e.altKey ||
        e.code !== 'KeyF' ||
        !(navigator.platform.startsWith('Mac') ? e.metaKey : e.ctrlKey)
      )
        return
      if ((e.target as Element)?.closest?.('.binding-key[aria-pressed=true]')) return
      if (document.querySelectorAll('[aria-modal=true]').length > 1) return
      e.preventDefault()
      input.current?.focus()
      input.current?.select()
    }
    window.addEventListener('keydown', search)
    return () => window.removeEventListener('keydown', search)
  }, [])
  return input
}

/** Groups that start closed. Searching, or opening one of their pages, opens them. */
const rarelyOpened = new Set<string>(['advanced', 'tools'])

export const fold = (s: string) => s.toLowerCase().replace(/\s/g, '')
function aliasMatch(id: SettingsSection, title: string, q: string, t: Translate, other: Translate) {
  if (id === 'projects') {
    for (const field of [
      'defaults',
      'teamId',
      'leadId',
      'worktreeId',
      'model',
      'engine',
      'effort',
      'access',
      'language',
      'instructions',
      'register',
      'remove',
    ] as const) {
      const key = `projectHub.${field}` as const
      if (fold(t(key)).includes(q) || fold(other(key)).includes(q)) return t(key)
    }
  }
  if (
    id === 'dictation' &&
    fold(t('voice.setup') + other('voice.setup') + t('search.speech') + other('search.speech')).includes(q)
  )
    return t('voice.setup')
  if (id === 'daemons') {
    for (const key of ['screenSwitch.name', 'daemonLink.start', 'cliDevice.install'] as const) {
      if (fold(t(key)).includes(q) || fold(other(key)).includes(q)) return t(key)
    }
  }
  if (id === 'mcp' && mcpCatalog.some((entry) => fold(entry.name).includes(q))) return t('settings.mcpCatalog')
  if (id === 'terminal' && ['d2coding', 'jetbrainsmono'].some((s) => s.includes(q))) return t('settings.terminalFont')
  if (
    id === 'history' &&
    [
      'claude',
      'codex',
      'opencode',
      'muse',
      'stats',
      'analytics',
      t('search.stats'),
      other('search.stats'),
      t('search.cache'),
      other('search.cache'),
    ].some((s) => s.includes(q))
  )
    return title
  if (id === 'ai' && ['claude', 'codex', 'antigravity', 'agy'].some((s) => s.includes(q))) return title
}

export function searchSettings(
  local: boolean,
  settings: ReturnType<typeof usePitterSettings>['settings'],
  q: string,
  t: Translate,
  other: Translate,
  phone = false,
) {
  function available(id: SettingsSection, key: string) {
    if (id === 'desktop') {
      if ((key === 'computerAwakeMode' || key === 'keepScreenOn') && !window.pitter?.caffeinate) return false
      if (
        [
          'showMenuBarIcon',
          'minimizeToTrayOnClose',
          'updateTrack',
          'automaticUpdateMode',
          'updateCheckInterval',
          'updateDelayDays',
          'updateLinkedComputers',
          'updateNow',
        ].includes(key) &&
        !window.pitter?.desktopOptions
      )
        return false
      if (
        (key === 'showMenuBarIcon' && window.pitter?.platform !== 'darwin') ||
        (key === 'minimizeToTrayOnClose' && window.pitter?.platform === 'darwin')
      )
        return false
    }
    if (!local && key === 'gitDefaults') return false
    if (!local && (key === 'restore' || key === 'pairingQr')) return false
    return true
  }
  const matches = (id: SettingsSection) => {
    const title = t(`settings.${id}`)
    if (fold(title).includes(q) || fold(other(`settings.${id}`)).includes(q)) return title
    for (const key of pages[id].items) {
      if (!available(id, key)) continue
      const label = t(`settings.${key}`)
      if (fold(label).includes(q) || fold(other(`settings.${key}`)).includes(q)) return label
    }
    return aliasMatch(id, title, q, t, other)
  }
  type Entry = { id: SettingsSection; match: string; target?: string }
  function addPreferences(id: SettingsSection, entries: Entry[]) {
    if (q && local && id === 'conversation') {
      const label = t('settings.chatPermissions')
      if (fold(label + other('settings.chatPermissions') + 'nativeChatPermissionMode').includes(q))
        entries.push({ id, match: label, target: 'chatPermissions' })
    }
    if (q && id in preferenceGroups) {
      for (const keys of Object.values(preferenceGroups[id as PreferencePage]) as (readonly PreferenceKey[])[]) {
        for (const key of keys) {
          if (!visiblePreference(key, local)) continue
          if (key === 'promptCacheTtlMs' && !settings.promptCacheTimerEnabled) continue
          const label = t(`settings.${key}`)
          const words = fold(
            label +
              other(`settings.${key}`) +
              key +
              (key === 'pinnedWorktreePlacement'
                ? 'showPinnedWorktreesInGroups' + t('search.pinned') + other('search.pinned')
                : key === 'diffFileEncoding'
                  ? encodingKeywords + t('search.charset') + other('search.charset')
                  : ''),
          )
          if (words.includes(q)) entries.push({ id, match: label, target: key })
        }
      }
    }
  }
  function addDirectLinks(id: SettingsSection, entries: Entry[]) {
    if (q && (id === 'mobileAccess' || id === 'emulator')) {
      for (const key of pages[id].items) {
        const label = t(`settings.${key}`)
        if (
          fold(label + other(`settings.${key}`) + (key === 'phonePairing' ? 'Tailscale Cloudflare QR' : '')).includes(q)
        ) {
          if (entries[0]?.match === label) entries.shift()
          entries.push({ id, match: label, target: key })
        }
      }
    }
    if (q && (id === 'plugins' || id === 'dictation')) {
      const direct =
        id === 'plugins'
          ? (['pluginDev', 'pluginBrowse'] as const)
          : (['voiceTest', 'terminalConfirmBeforeInsert'] as const)
      for (const key of direct) {
        const label = t(`settings.${key}`)
        const alias = key === 'pluginDev' ? 'devPluginPaths plugins.devLoad plugins.devUnload' : key
        if (fold(label + other(`settings.${key}`) + alias).includes(q)) {
          if (entries[0]?.match === label) entries.shift()
          entries.push({ id, match: label, target: key })
        }
      }
    }
  }
  function addCommands(id: SettingsSection, entries: Entry[]) {
    if (q && id === 'shortcuts') {
      for (const key of actions) {
        if (!local && localOnly(key)) continue
        const label = actionLabel(key, t)
        if (fold(label + actionLabel(key, other)).includes(q)) entries.push({ id, match: label, target: key })
      }
    }
    if (q && id === 'hostOptions') {
      for (const key of hostPreferenceKeys) {
        const label = t(`hostPrefs.${key}`)
        if (fold(label + other(`hostPrefs.${key}`)).includes(q))
          entries.push({ id, match: label, target: 'host-' + (key === 'shellNames' ? 'inheritShell' : key) })
      }
    }
  }
  return groups
    .map(([name, ids]) => ({
      name,
      rows: ids.flatMap((id) => {
        if (id === 'dev' && (!import.meta.env.DEV || !local)) return []
        // Only the desktop app can change these. Elsewhere the page would hold a single sentence.
        if (id === 'advanced' && !window.pitter?.network) return []
        if (
          !local &&
          !(phone && id === 'launch') &&
          (name === 'tools' ||
            [
              'mobileAccess',
              'history',
              'providers',
              'guide',
              'privacy',
              'desktop',
              'advanced',
              'floating',
              'quick',
              'cleanup',
              'launch',
              'taskFilters',
              'dictation',
              'hostOptions',
            ].includes(id))
        )
          return []
        const match = matches(id)
        const entries: Entry[] = match ? [{ id, match }] : []
        if (id === 'general' && match === t('settings.advancedMode')) entries[0]!.target = 'advancedMode'
        addPreferences(id, entries)
        addDirectLinks(id, entries)
        addCommands(id, entries)
        return entries
      }),
    }))
    .filter((g) => g.rows.length)
}
