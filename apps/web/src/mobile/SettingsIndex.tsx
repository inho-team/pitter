import { Bell, ChevronRight, MonitorSmartphone, Settings, Smartphone } from 'lucide-react'
import { useId } from 'react'
import { useI18n } from '../i18n/index.js'
import type { MessageKey } from '../i18n/en.js'
import { fold } from '../settings/SettingsNav.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import { useSearchTranslation } from '../settings/use-search-translation.js'
import type { AdminKind } from './AdminScreen.js'

export const titles = {
  basics: 'settings.general',
  notifications: 'settings.notifications',
  agent: 'settings.startAgentMenu',
  hosts: 'mobile.admin.hosts',
  remote: 'mobile.admin.remote',
} as const
/** Labels inside each page, so searching for a visible setting finds the page that holds it. */
const labels: Record<keyof typeof titles, readonly MessageKey[]> = {
  basics: [
    'settings.theme',
    'settings.language',
    'settings.chatSendShortcut',
    'settings.chatQueueFollowUps',
    'screenSwitch.name',
    'mobile.remoteDaemons',
  ],
  notifications: [
    'mobile.push',
    'mobile.alert80',
    'mobile.moreAlerts',
    'settings.notify.needsYou',
    'settings.notify.level',
    'settings.notify.workDone',
    'settings.notify.failed',
    'settings.notify.inbox',
    'settings.notify.pushPr',
    'settings.notify.prChecks',
    'settings.notify.prPassed',
    'settings.notify.dnd',
  ],
  agent: [],
  hosts: ['screenSwitch.name', 'hostComputer.allow', 'daemonLink.add'],
  remote: ['remote.addPhone', 'remote.keepPhoneSize', 'remote.restoreAfter'],
}
export type PhonePage = Exclude<keyof typeof titles, AdminKind>

const icons = { basics: Settings, notifications: Bell, hosts: MonitorSmartphone, remote: Smartphone } as const

export function SettingsIndex({
  query,
  change,
  open,
  admin,
}: {
  query: string
  change(value: string): void
  open(page: PhonePage): void
  admin?: (kind: AdminKind) => void
}) {
  const { lang, t } = useI18n()
  const other = useSearchTranslation(lang, query)
  const { hasNotificationLevel } = usePitterSettings()
  const q = fold(query)
  function matches(id: keyof typeof titles) {
    const key = titles[id]
    if (!q || fold(t(key) + other(key)).includes(q)) return true
    const keys = labels[id].filter((label) => {
      if (label === 'screenSwitch.name' || label === 'mobile.remoteDaemons') return id === 'hosts' || !admin
      if (label === 'settings.notify.level' || label === 'settings.notify.failed') return hasNotificationLevel
      return true
    })
    if (keys.some((label) => fold(t(label)).includes(q) || fold(other(label)).includes(q))) return true
    if (id === 'remote') return ['qr', 'tailscale', 'cloudflare'].some((word) => word.includes(q))
    return false
  }
  const hints = useId()
  function row(id: keyof typeof icons) {
    const Icon = icons[id]
    return (
      <button
        key={id}
        type="button"
        aria-label={t(titles[id])}
        aria-describedby={hints + id}
        onClick={() => (id === 'hosts' || id === 'remote' ? admin?.(id) : open(id))}
      >
        <Icon size={20} aria-hidden="true" />
        <strong>
          {t(titles[id])}
          <small id={hints + id}>{t(`mobile.settingsHint.${id}`)}</small>
        </strong>
        <ChevronRight size={18} aria-hidden="true" />
      </button>
    )
  }
  const main = (['basics', 'notifications'] as const).filter(matches)
  const devices = admin ? (['hosts', 'remote'] as const).filter(matches) : []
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
      {!main.length && !devices.length && <p role="status">{t('field.noMatch')}</p>}
    </>
  )
}
