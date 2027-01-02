import { createHash } from 'node:crypto'
import { route } from './route.js'

/** Makes the cache version from the names of precached files (order does not matter). */
export function cacheVersion(files: readonly string[]): string {
  return createHash('sha256')
    .update([...files].sort().join('\n'))
    .digest('hex')
    .slice(0, 12)
}

/** The service worker source written to dist/sw.js at build time. */
export function swSource(version: string, precache: readonly string[], locales: Record<string, string[]> = {}): string {
  return `// Pitter service worker (generated at build time). Caches only the app shell and does not touch /api.
const CACHE = ${JSON.stringify(`pitter-${version}`)}
const SHELL = ${JSON.stringify(precache)}
const LOCALES = ${JSON.stringify(locales)}
const lang = new URLSearchParams(self.location.search).get('lang') === 'ko' ? 'ko' : 'en'
const PRECACHE = [...new Set([...SHELL, ...(LOCALES[lang] || [])])]
const route = ${route.toString()}

self.addEventListener('install', (e) => {
  self.skipWaiting()
  // Asks the server again so old files left in the HTTP cache do not enter the new cache.
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(PRECACHE.map((u) => new Request(new URL(u, self.location.origin), { cache: 'no-cache' })))),
  )
})

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => /^(pitter|krill)-/.test(n) && n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  )
})

// Web push: every push must show a notification (iOS ends the subscription otherwise).
self.addEventListener('push', (e) => {
  let d = {}
  try {
    d = (e.data && e.data.json()) || {}
  } catch (_) {
    d = {}
  }
  e.waitUntil(
    self.registration.showNotification(d.title || 'Pitter', {
      body: d.body || '',
      tag: d.tag || undefined,
      // Alerts again even when a notification with the same tag changes (Work done after Needs you, and so on).
      renotify: !!d.tag,
      data: destination(d),
      icon: '/icon-192.png',
      badge: '/icon-192.png',
    }),
  )
})

function destination({ kind, assistant, checksTarget, approvalId, space, run, session, terminal, chat, usage }) {
  if (assistant === true || (kind === 'phone' && ['digest', 'upcoming', 'staleAsk', 'stalledWork', 'idleTicket'].includes(assistant))) return { assistant: true }
  if (kind === 'alert80' || usage) return { usage: true }
  if (checksTarget) return { checksTarget }
  if (approvalId) return { approvalId }
  if (space) return { space }
  if (run) return { run }
  if (terminal) return { terminal }
  if (session) return { session }
  if (chat) return { chat }
}

function address({ assistant, checksTarget, approvalId, space, run, session, terminal, chat, usage }) {
  const enc = encodeURIComponent
  if (assistant) return ['/?assistant=1', 'open-assistant']
  if (usage) return ['/?usage=1', 'open-usage']
  if (checksTarget) return ['/?checks=' + enc(checksTarget), 'open-checks']
  if (approvalId) return ['/?approval=' + enc(approvalId), 'open-approval']
  if (space) return ['/?space=' + enc(space), 'open-space']
  if (run) return ['/?run=' + enc(run), 'open-run']
  if (terminal) return ['/?terminalHost=' + enc(terminal.hostId) + '&terminal=' + enc(terminal.terminalId), 'open-terminal']
  if (session) return ['/?sessionHost=' + enc(session.hostId) + '&session=' + enc(session.sessionId), 'open-session']
  if (chat) return ['/?chatHost=' + enc(chat.hostId) + '&chat=' + enc(chat.sessionId), 'open-chat']
  return ['/']
}

self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  const data = destination(e.notification.data || {})
  const [path, type] = address(data || {})
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const mine = list.find((c) => c.url.startsWith(self.location.origin))
      if (!mine) return self.clients.openWindow(path)
      if (type === 'open-assistant') mine.postMessage({ type })
      else if (type) mine.postMessage({ type, ...data })
      return mine.focus()
    }),
  )
})

self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method && req.method !== 'GET') return
  const kind = route(new URL(req.url), self.location.origin, req.mode === 'navigate')
  // Both fetches forward the browser request and its cancellation. Shell and asset cache fallbacks have no API deadline.
  if (kind === 'shell') {
    // Network first. If unreachable or 5xx (such as a 502 when Pitter is off behind Tailscale), shows the cached shell
    // so the app can show its not-connected screen.
    const shell = () => caches.open(CACHE).then((c) => c.match('/index.html'))
    e.respondWith(
      fetch(req, { cache: 'no-cache' })
        .then((res) => (res.status >= 500 ? shell().then((hit) => hit || res) : res))
        .catch(shell),
    )
  } else if (kind === 'cache') {
    e.respondWith(
      caches.open(CACHE).then((c) =>
        // Even if the server sends Vary: Origin, hashed files are the same, so Vary is ignored (module requests carry Origin).
        c.match(req, { ignoreVary: true }).then(
          (hit) =>
            hit ||
            fetch(req).then((res) => {
              // If the server answers a missing old asset with index.html (200), HTML would be cached in place of JS, so it is not stored.
              const html = (res.headers.get('content-type') || '').startsWith('text/html')
              if (res.ok && !html) e.waitUntil(c.put(req, res.clone()))
              return res
            }),
        ),
      ),
    )
  }
})
`
}
