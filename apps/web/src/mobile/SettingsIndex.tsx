import { useI18n } from '../i18n/index.js'
import { fold, searchSettings } from '../settings/SettingsNav.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import { useSearchTranslation } from '../settings/use-search-translation.js'
import type { AdminKind } from './AdminScreen.js'

const computer = ['conversation', 'terminal', 'editor', 'review', 'linkRouting', 'launch', 'general'] as const
export const titles = {
  ai: 'settings.ai',
  projects: 'projectHub.title',
  basics: 'settings.general',
  notifications: 'settings.notifications',
  newTab: 'settings.newTabMenuLayout',
  agent: 'settings.startAgentMenu',
  fonts: 'settings.fonts',
  conversation: 'settings.conversation',
  terminal: 'settings.terminal',
  editor: 'settings.editor',
  review: 'settings.review',
  linkRouting: 'settings.linkRouting',
  launch: 'settings.launch',
  general: 'mobile.moreGeneral',
  hosts: 'mobile.admin.hosts',
  remote: 'mobile.admin.remote',
} as const
export type PhonePage = Exclude<keyof typeof titles, AdminKind>

export function isComputerPage(page: PhonePage): page is (typeof computer)[number] {
  return computer.some((id) => page === id)
}

export function SettingsIndex({
  query,
  change,
  open,
  admin,
  agent,
  projects,
}: {
  query: string
  change(value: string): void
  open(page: PhonePage): void
  admin?: (kind: AdminKind) => void
  agent: boolean
  projects: boolean
}) {
  const { lang, t } = useI18n()
  const { settings } = usePitterSettings()
  const other = useSearchTranslation(lang, query)
  const q = fold(query)
  const hits = q ? searchSettings(false, settings, q, t, other, true).flatMap((group) => group.rows) : []
  function matches(id: keyof typeof titles) {
    const key = titles[id]
    if (!q || fold(t(key) + other(key)).includes(q)) return true
    if (id === 'basics')
      return (
        [
          'settings.theme',
          'settings.language',
          'settings.chatSendShortcut',
          'settings.chatQueueFollowUps',
          'screenSwitch.name',
          'mobile.remoteDaemons',
        ] as const
      ).some((k) => fold(t(k) + other(k)).includes(q))
    if (id === 'remote') return ['qr', 'tailscale', 'cloudflare'].some((word) => word.includes(q))
    if (id === 'ai' && fold(t('usage.dashboard') + other('usage.dashboard')).includes(q)) return true
    if (
      id === 'notifications' &&
      fold(t('mobile.push') + other('mobile.push') + t('mobile.alert80') + other('mobile.alert80')).includes(q)
    )
      return true
    return hits.some((hit) => hit.id === id && (id !== 'general' || !!hit.target))
  }
  function row(id: keyof typeof titles) {
    return (
      <button key={id} type="button" onClick={() => (id === 'hosts' || id === 'remote' ? admin?.(id) : open(id))}>
        {t(titles[id])}
        <span aria-hidden>›</span>
      </button>
    )
  }
  const main = (['ai', 'projects', 'basics', 'notifications', 'newTab', 'agent', 'fonts'] as const).filter(
    (id) => (agent || id !== 'agent') && (projects || id !== 'projects') && matches(id),
  )
  const devices = admin ? (['hosts', 'remote'] as const).filter(matches) : []
  const shared = computer.filter(matches)
  return (
    <>
      <input
        className="phone-search"
        type="search"
        aria-label={t('settings.search')}
        placeholder={t('settings.search')}
        value={query}
        onChange={(event) => change(event.target.value)}
      />
      {main.length > 0 && <div className="phone-links">{main.map(row)}</div>}
      {devices.length > 0 && (
        <>
          <h2>{t('mobile.admin')}</h2>
          <div className="phone-links">{devices.map(row)}</div>
        </>
      )}
      {shared.length > 0 && (
        <details key={q ? 'results' : 'closed'} open={!!q} className="phone-links">
          <summary>{t('mobile.computerSettings')}</summary>
          <p className="mobile-shared-hint">{t('mobile.sharedHint')}</p>
          {shared.map(row)}
        </details>
      )}
      {!main.length && !devices.length && !shared.length && <p role="status">{t('field.noMatch')}</p>}
    </>
  )
}
