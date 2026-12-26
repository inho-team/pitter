import { REQUEST_MS } from '../request-timeout.js'
import type {
  BrowserImportSource,
  BrowserPage,
  BrowserServer,
  BrowserSitePermissions,
  BrowserVisit,
  BrowserScreenMessage,
  PickedElement,
} from '@pitter/protocol'
import type { PitterClient } from './types.js'
import { socketMessage, type Transport } from './transport.js'

export function browser(ctx: Transport): Pick<PitterClient, 'browser'> {
  return {
    browser: {
      open: (url, at) =>
        ctx.call('/api/v1/browser/pages', { method: 'POST', body: JSON.stringify({ url, ...(at ? { at } : {}) }) }),
      openDoc: (doc) => ctx.call('/api/v1/browser/docs', { method: 'POST', body: JSON.stringify(doc) }),
      createProfile: (name) => ctx.call('/api/v1/browser/profiles', { method: 'POST', body: JSON.stringify({ name }) }),
      renameProfile: (id, name) =>
        ctx.call(`/api/v1/browser/profiles/${encodeURIComponent(id)}`, {
          method: 'PUT',
          body: JSON.stringify({ name }),
        }),
      deleteProfile: (id) => ctx.call(`/api/v1/browser/profiles/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      switchProfile: (id, profile) =>
        ctx.call(ctx.page(id, '/profile'), { method: 'PUT', body: JSON.stringify({ profile }) }),
      navigate: (id, url, typed, host) =>
        ctx.call(ctx.page(id, '/navigate'), {
          method: 'POST',
          body: JSON.stringify({ url, ...(typed ? { typed } : {}), ...(host ? { host } : {}) }),
        }),
      act: (id, a) => ctx.call(ctx.page(id, '/act'), { method: 'POST', body: JSON.stringify(a) }),
      reopen: async () =>
        (await ctx.call<{ page: BrowserPage | null }>('/api/v1/browser/reopen', { method: 'POST' })).page,
      history: async (text, limit) =>
        (
          await ctx.call<{ visits: BrowserVisit[] }>(
            `/api/v1/browser/history?${ctx.q({ q: text, limit: String(limit) })}`,
          )
        ).visits,
      forget: (url) => ctx.call(`/api/v1/browser/history${url ? `?${ctx.q({ url })}` : ''}`, { method: 'DELETE' }),
      setSearch: (engine) => ctx.call('/api/v1/browser/search', { method: 'PUT', body: JSON.stringify({ engine }) }),
      setPrefs: (p) => ctx.call('/api/v1/browser/prefs', { method: 'PUT', body: JSON.stringify(p) }),
      top: async () => (await ctx.call<{ visits: BrowserVisit[] }>('/api/v1/browser/top')).visits,
      icon: (url) => {
        let icon = ctx.icons.get(url)
        if (!icon) {
          icon = fetch(`${ctx.base}/api/v1/browser/icon?${ctx.q({ url })}`, {
            signal: AbortSignal.timeout(REQUEST_MS),
            credentials: 'same-origin',
            headers: ctx.token ? { authorization: `Bearer ${ctx.token}` } : {},
          })
            .then(async (r) => (r.ok ? URL.createObjectURL(await r.blob()) : undefined))
            .catch(() => undefined)
          ctx.icons.set(url, icon)
          // Those not received yet are asked for again next time.
          void icon.then((x) => x ?? ctx.icons.delete(url))
        }
        return icon
      },
      permissions: async () =>
        (await ctx.call<{ sites: BrowserSitePermissions[] }>('/api/v1/browser/permissions')).sites,
      setPermission: (p) => ctx.call('/api/v1/browser/permissions', { method: 'PUT', body: JSON.stringify(p) }),
      clearData: (profile) =>
        ctx.call(`/api/v1/browser/data${profile ? `?${ctx.q({ profile })}` : ''}`, { method: 'DELETE' }),
      importSources: async () =>
        (await ctx.call<{ sources: BrowserImportSource[] }>('/api/v1/browser/import/sources')).sources,
      importSites: (source, profile) => ctx.call(`/api/v1/browser/import/sites?${ctx.q({ source, profile })}`),
      import: (a) => ctx.call('/api/v1/browser/import', { method: 'POST', body: JSON.stringify(a) }),
      importFile: (text, into) =>
        ctx.call('/api/v1/browser/import/file', { method: 'POST', body: JSON.stringify({ text, into }) }),
      servers: async (ports) =>
        (
          await ctx.call<{ servers: BrowserServer[] }>('/api/v1/browser/servers', {
            method: 'POST',
            body: JSON.stringify({ ports }),
          })
        ).servers,
      download: (id, a) =>
        ctx.call(`/api/v1/browser/downloads/${encodeURIComponent(id)}`, {
          method: 'POST',
          body: JSON.stringify({ do: a }),
        }),
      back: (id) => ctx.call(ctx.page(id, '/back'), { method: 'POST' }),
      reload: (id) => ctx.call(ctx.page(id, '/reload'), { method: 'POST' }),
      close: (id) => ctx.call(ctx.page(id), { method: 'DELETE' }),
      reclaim: (id) => ctx.call(ctx.page(id, '/reclaim'), { method: 'POST' }),
      finishSpace: (id) => ctx.call(ctx.space(id), { method: 'DELETE' }),
      takeSpace: (id, remote) =>
        ctx.call(ctx.space(id, '/take'), { method: 'POST', body: JSON.stringify(remote ? { remote: true } : {}) }),
      watch: (id, handlers) => {
        const params = new URLSearchParams({ page: id, cursor: '1', ...(ctx.token ? { token: ctx.token } : {}) })
        const sock = new WebSocket(`${ctx.base.replace(/^http/, 'ws')}/api/v1/browser-ws?${params}`)
        sock.binaryType = 'arraybuffer'
        sock.onopen = () => handlers.opened()
        sock.onmessage = (e) => {
          if (e.data instanceof ArrayBuffer) return handlers.frame(e.data)
          const message = socketMessage<BrowserScreenMessage>(e.data)
          if (message) handlers.message(message)
        }
        sock.onclose = (e) => handlers.closed(e.code)
        return {
          send: (m) => {
            if (sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify(m))
          },
          close: () => {
            sock.onopen = sock.onmessage = sock.onclose = null
            sock.close()
          },
        }
      },
      returnSpace: (id, saveSite) =>
        ctx.call(ctx.space(id, '/return'), { method: 'POST', body: JSON.stringify(saveSite ? { saveSite } : {}) }),
      answerSpace: (id, ask, allow) =>
        ctx.call(ctx.space(id, '/answer'), { method: 'POST', body: JSON.stringify({ ask, allow }) }),
      pick: async (id, signal, copy) =>
        (
          await ctx.call<{ element: PickedElement | null }>(ctx.page(id, '/pick'), {
            method: 'POST',
            signal,
            body: JSON.stringify(copy ? { copy } : {}),
          })
        ).element,
      pickStep: async (id, step) =>
        (
          await ctx.call<{ element: PickedElement | null }>(ctx.page(id, '/pick/step'), {
            method: 'POST',
            body: JSON.stringify(step),
          })
        ).element,
      mark: (id, marks) => ctx.call(ctx.page(id, '/marks'), { method: 'PUT', body: JSON.stringify({ marks }) }),
      send: async (m) => {
        await ctx.call('/api/v1/browser/send', { method: 'POST', body: JSON.stringify(m) })
      },
      resetLogin: () => ctx.call('/api/v1/browser/login/reset', { method: 'POST' }),
    },
  }
}
