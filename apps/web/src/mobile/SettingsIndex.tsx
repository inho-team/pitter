import { useI18n } from '../i18n/index.js'
import { fold } from '../settings/SettingsNav.js'
import { useSearchTranslation } from '../settings/use-search-translation.js'
import type { AdminKind } from './AdminScreen.js'

export const titles = {
  basics: 'settings.general',
  notifications: 'settings.notifications',
  agent: 'settings.startAgentMenu',
  hosts: 'mobile.admin.hosts',
  remote: 'mobile.admin.remote',
} as const
export type PhonePage = Exclude<keyof typeof titles, AdminKind>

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
  const q = fold(query)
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
          ...(!admin ? (['screenSwitch.name', 'mobile.remoteDaemons'] as const) : []),
        ] as const
      ).some((k) => fold(t(k) + other(k)).includes(q))
    if (id === 'remote') return ['qr', 'tailscale', 'cloudflare'].some((word) => word.includes(q))
    if (
      id === 'notifications' &&
      fold(t('mobile.push') + other('mobile.push') + t('mobile.alert80') + other('mobile.alert80')).includes(q)
    )
      return true
    return false
  }
  function row(id: keyof typeof titles) {
    return (
      <button key={id} type="button" onClick={() => (id === 'hosts' || id === 'remote' ? admin?.(id) : open(id))}>
        {t(titles[id])}
        <span aria-hidden>›</span>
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
