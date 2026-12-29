import { DOC_SCHEME, type BrowserDownload } from '@pitter/protocol'
import { app, session, type DownloadItem, type Session } from 'electron'
import { mkdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { baseAgent, headersFor, REWRITTEN, withoutApp } from '../browser-identity.js'
import { requestStarted, requestFinished } from './network.js'
import { freePath } from '../downloads.js'
import { isSecurityKey, mayUseKey } from '../passkeys/requests.js'
import {
  type Page,
  DOCS,
  DOC_INSIDE,
  SAFE_PERMISSIONS,
  SAME_AS,
  mediaKinds,
  markDownloaded,
  WEB_REQUESTS,
  MAX_DOWNLOADS,
  type HostState,
  type HostRuntime,
} from './contracts.js'

export function createSessions(state: HostState, host: () => HostRuntime) {
  /** Electron's value without the app name. */
  const agent = withoutApp(app.userAgentFallback)
  const mode = () => state.events?.identity() ?? 'native'
  const docSession = (): Session => {
    const known = host().sessions.get(DOCS)
    if (known) return known.ses
    const ses = session.fromPartition('pitter-docs')
    host().sessions.set(DOCS, { ses, items: new Set() })
    ses.setUserAgent(baseAgent(agent, mode()))
    // Also send connections opened ahead without a request (preconnect) and WebRTC TCP to a place where nobody listens.
    void ses.setProxy({ mode: 'fixed_servers', proxyRules: '127.0.0.1:9', proxyBypassRules: '<-loopback>' })
    // Block everything first and then open the way to read files, so a document cannot send out the files it read.
    ses.webRequest.onBeforeRequest((d, done) => {
      const ours = d.url.startsWith(`${DOC_SCHEME}://`)
      if (ours && d.resourceType === 'mainFrame') {
        const p = [...host().pages.values()].find((x) => host().live(x.id)?.id === d.webContentsId)
        if (p) state.events?.docStarted(p.id)
      }
      done({ cancel: !ours && !DOC_INSIDE.test(d.url) })
    })
    ses.setPermissionRequestHandler((_wc, permission, done) => done(permission === 'fullscreen'))
    ses.setPermissionCheckHandler((_wc, permission) => permission === 'fullscreen')
    ses.on('will-download', (e) => e.preventDefault())
    ses.registerPreloadScript({ type: 'frame', filePath: state.opts.preload })
    ses.protocol.handle(DOC_SCHEME, (req) =>
      state.events && req.method === 'GET'
        ? state.events.readDoc({ url: req.url, range: req.headers.get('range') ?? undefined, signal: req.signal })
        : new Response(null, { status: 405 }),
    )
    return ses
  }
  const sessionOf = (jar: string, owner: Page['owner']): Session => {
    const spaceId = owner === 'agent' ? jar.split(':')[0]! : jar
    const known = host().sessions.get(jar)
    if (known) return known.ses
    if (spaceId === DOCS) return docSession()
    // Without `persist:` it stays in memory only. login encrypts and stores my logins separately (design section 7.4).
    // Only profiles with extensions on are kept on disk. Electron does not run extensions in a memory session.
    const profile = host().profileOf(jar)
    const partition = profile && host().ext.partitionOf(profile)
    const ses = session.fromPartition(partition ?? `pitter-browser-${jar}`)
    const items = new Set<DownloadItem>()
    host().sessions.set(jar, { ses, items })
    const via = host().vias.get(jar)
    if (via) host().routes.set(jar, host().takeRoute(ses, via))
    ses.setUserAgent(baseAgent(agent, mode()))
    ses.webRequest.onBeforeSendHeaders({ urls: partition ? WEB_REQUESTS : REWRITTEN }, (d, done) => {
      const headers = headersFor(d.url, d.resourceType === 'mainFrame', d.requestHeaders, agent)
      done({ requestHeaders: (partition && host().ext.engine()?.headers(ses, d, headers)) || headers })
    })
    if (owner === 'user') {
      ses.webRequest.onCompleted(requestFinished)
      ses.webRequest.onErrorOccurred(requestFinished)
      ses.webRequest.onBeforeRedirect(requestFinished)
    }
    ses.webRequest.onBeforeRequest((d, done) => {
      if (owner === 'user') requestStarted(d)
      const p = d.resourceType === 'mainFrame' && d.method !== 'GET' && host().pageOf(d.webContents ?? null)
      if (p) p.post = true
      const cancel = !state.events?.allows(d.url, !!via)
      const engine = partition && !cancel ? host().ext.engine() : undefined
      if (engine) engine.request(ses, d, done)
      else done({ cancel })
    })
    ses.setPermissionRequestHandler((wc, permission, done, details) => {
      const p = host().pageOf(wc)
      if (!p) return done(false)
      if (!host().byUser(p)) {
        const kinds =
          permission === 'media'
            ? mediaKinds((details as Electron.MediaAccessPermissionRequest).mediaTypes)
            : [permission]
        void host()
          .askForAgent(p, kinds, host().origin(details.requestingUrl))
          .then((ok) => ok && (permission !== 'media' || host().bySystem(kinds)))
          .then(done, () => done(false))
        return
      }
      if (SAFE_PERMISSIONS.has(permission)) return done(true)
      const from = host().origin(details.requestingUrl)
      const answer =
        permission === 'openExternal'
          ? host().askApp(p, from, (details as Electron.OpenExternalPermissionRequest).externalURL)
          : permission === 'media'
            ? host().askMedia(p, mediaKinds((details as Electron.MediaAccessPermissionRequest).mediaTypes), from)
            : host().ask(p, [SAME_AS[permission] ?? permission], from)
      void answer.then(
        (ok) => {
          if (ok && permission === 'media') p.dirty = true
          done(ok)
        },
        () => done(false),
      )
    })
    ses.setPermissionCheckHandler((_wc, permission, from, details) => {
      if (SAFE_PERMISSIONS.has(permission)) return owner === 'user' || host().taken.has(spaceId)
      if (mayUseKey(permission, details.securityOrigin)) return owner === 'user' || host().taken.has(spaceId)
      const kinds =
        permission === 'media'
          ? mediaKinds(details.mediaType ? [details.mediaType] : [])
          : [SAME_AS[permission] ?? permission]
      return kinds.some(
        (k) =>
          host().answered(spaceId, host().origin(from), k) === true &&
          (permission !== 'media' || state.opts.systemMedia.has(k)),
      )
    })
    const names = new Set<string>()
    ses.on('will-download', (_e, item) => {
      const dir = owner === 'user' ? app.getPath('downloads') : join(state.opts.downloadsDir, spaceId)
      mkdirSync(dir, { recursive: true })
      // The extension's handler runs first and sets the name and location. The location is the one the user chose in the save dialog.
      const at = host().ext.placeOf(item)
      const path = at && 'path' in at ? at.path : freePath(dir, at?.name ?? item.getFilename(), names)
      names.add(path)
      item.setSavePath(path)
      items.add(item)
      if (owner === 'user') {
        const id = `d${++state.downloadSeq}`
        const view: BrowserDownload = {
          id,
          name: basename(path),
          received: 0,
          total: item.getTotalBytes(),
          state: 'active',
        }
        host().downloads.set(id, { view, item, path })
        for (const [old, d] of host().downloads)
          if (host().downloads.size > MAX_DOWNLOADS && d.view.state !== 'active') host().downloads.delete(old)
        item.on('updated', () => {
          view.received = item.getReceivedBytes()
          view.total = item.getTotalBytes()
          host().tellDownloads(false)
        })
        item.once('done', (_d, state) => {
          view.received = item.getReceivedBytes()
          view.state = state === 'completed' ? 'done' : state === 'cancelled' ? 'cancelled' : 'failed'
          host().tellDownloads()
        })
        host().tellDownloads()
      }
      item.once('done', (_d, state) => {
        items.delete(item)
        names.delete(path)
        if (state !== 'completed') return
        markDownloaded(path)
        if (owner === 'user') app.dock?.downloadFinished(path)
      })
    })
    ses.setDevicePermissionHandler((d) => mayUseKey(d.deviceType, d.origin) && isSecurityKey(d.device))
    ses.on('select-hid-device', (e, d, done) => {
      e.preventDefault()
      done(mayUseKey('hid', d.frame?.url) ? d.deviceList.find(isSecurityKey)?.deviceId : undefined)
    })
    ses.on('select-webauthn-account', (e, d, done) => {
      e.preventDefault()
      void host()
        .askAccount(d)
        .then(done, () => done(null))
    })
    ses.registerPreloadScript({ type: 'frame', filePath: state.opts.passkeyPreload })
    if (owner === 'user') ses.registerPreloadScript({ type: 'frame', filePath: state.opts.preload })
    if (owner === 'user') ses.cookies.on('changed', () => host().loginOf(spaceId).touch())
    return ses
  }

  return { agent, mode, sessionOf }
}
