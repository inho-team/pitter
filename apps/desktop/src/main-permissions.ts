import type { Session, WebContents } from 'electron'

// The app window shares its session with the voice HUD and connection screen.
// Browser tabs use separate partitions with their own permission prompts.
export function installMainPermissions(
  session: Pick<Session, 'setPermissionCheckHandler' | 'setPermissionRequestHandler'>,
  main: () => WebContents | undefined,
  origin: () => string,
) {
  function trusted(wc: WebContents | null, top: boolean, ...urls: (string | undefined)[]) {
    if (!wc || wc !== main() || wc.isDestroyed() || !top) return false
    const site = URL.parse(origin())
    return (
      !!site &&
      ['http:', 'https:'].includes(site.protocol) &&
      [wc.getURL(), ...urls].every((url) => !!url && URL.parse(url)?.origin === site.origin)
    )
  }
  // Terminal paste, copy buttons and the scene viewer. Desktop notifications
  // use native IPC and do not require a renderer notification grant.
  function allowed(permission: string, kinds: string[]) {
    if (permission === 'media') return kinds.length === 1 && (kinds[0] === 'audio' || kinds[0] === 'video') // dictation or device pairing
    return ['clipboard-read', 'clipboard-sanitized-write', 'fullscreen'].includes(permission)
  }
  session.setPermissionCheckHandler(
    (wc, permission, from, d) =>
      trusted(wc, d.isMainFrame, from, d.requestingUrl ?? from, d.securityOrigin ?? from) &&
      allowed(permission, d.mediaType ? [d.mediaType] : []),
  )
  session.setPermissionRequestHandler((wc, permission, done, d) => {
    done(
      trusted(wc, d.isMainFrame, d.requestingUrl) && allowed(permission, 'mediaTypes' in d ? (d.mediaTypes ?? []) : []),
    )
  })
}
