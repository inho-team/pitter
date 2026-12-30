// Historical Orca (MIT) permission grouping is documented in packages/core-runtime/PORTS.md.
import type { Translate } from '../../i18n/index.js'

export function siteOf(pattern: string): string | undefined {
  const match = /^(?:\*|https?|wss?|ftp):\/\/(?:\*\.)?([a-z0-9.-]+|\[[a-f0-9:]+\])(?::(?:\d+|\*))?\//i.exec(pattern)
  if (!match) return
  try {
    return new URL('https://' + match[1]).hostname || undefined
  } catch {
    return
  }
}

const warnings = [
  ['historyWrite', 'history'],
  ['history', 'tabs', 'webNavigation', 'sessions', 'favIcon'],
  ['bookmarks', 'bookmarks'],
  ['clipboardRead', 'clipboardRead'],
  ['clipboardWrite', 'clipboardWrite'],
  ['downloads', 'downloads', 'downloads.open', 'downloads.shelf'],
  ['nativeMessaging', 'nativeMessaging'],
  ['notifications', 'notifications'],
  ['privacy', 'privacy'],
  ['management', 'management'],
  ['proxy', 'proxy'],
  ['contentSettings', 'contentSettings'],
  ['geolocation', 'geolocation'],
  ['topSites', 'topSites'],
  ['debugger', 'debugger'],
  ['blockContent', 'declarativeNetRequest', 'declarativeNetRequestWithHostAccess', 'webRequestBlocking'],
  ['screenCapture', 'desktopCapture', 'tabCapture'],
  ['email', 'identity.email'],
] as const

export function accessLines(permissions: string[], hosts: string[], t: Translate): string[] {
  const requested = new Set(permissions)
  const lines: string[] = []
  const sites = new Set<string>()
  for (const pattern of hosts) {
    const site = siteOf(pattern)
    if (!site) {
      lines.push(t('extensions.access.allSites'))
      sites.clear()
      break
    }
    sites.add(site)
  }
  if (sites.size) {
    const hosts = [...sites].slice(0, 3).join(', ')
    lines.push(
      sites.size > 3
        ? t('extensions.access.moreSites', { hosts, n: sites.size - 3 })
        : t('extensions.access.sites', { hosts }),
    )
  }
  for (const [key, ...keys] of warnings) {
    if (key === 'history' && requested.has('history')) continue
    if (keys.some((k) => requested.has(k))) lines.push(t(`extensions.access.${key}`))
  }
  return lines
}
export function needsLogin(permissions: string[]) {
  return permissions.includes('identity') || permissions.includes('identity.email')
}
