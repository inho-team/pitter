import { app } from 'electron'
import { rmSync } from 'node:fs'
import { baseAgent } from '../browser-identity.js'
import { writeCookies } from '../browser-login.js'
import { ME, jarOf, AT, ICONS_KEPT, type DesktopBrowserHost, type HostState, type HostRuntime } from './contracts.js'

export function createNavigation(
  state: HostState,
  runtime: HostRuntime,
): Pick<
  DesktopBrowserHost,
  | 'bind'
  | 'open'
  | 'navigate'
  | 'back'
  | 'act'
  | 'display'
  | 'identify'
  | 'icon'
  | 'clearData'
  | 'addCookies'
  | 'addPasswords'
  | 'dropProfile'
> {
  return {
    bind: (e) => {
      state.events = e
      // Delete agent downloads left by an earlier run that ended abnormally. Leave those of a second running app alone.
      if (app.hasSingleInstanceLock()) rmSync(state.opts.downloadsDir, { recursive: true, force: true })
    },
    open: runtime.open,
    navigate: (pageId, url) => {
      const waiting = [...runtime.held.values()].find((w) => w.has(pageId))
      if (waiting) return void waiting.set(pageId, { ...waiting.get(pageId)!, url })
      const wc = runtime.live(pageId)
      if (!wc) return
      const p = runtime.pages.get(pageId)
      if (p) runtime.go(p, url)
      if (p?.placed) wc.focus()
      else if (p) p.wantsFocus = true
    },
    back: (pageId) => runtime.live(pageId)?.navigationHistory.goBack(),
    act: (pageId, a) => {
      const p = runtime.pages.get(pageId)
      const wc = runtime.live(pageId)
      if (!p || !wc) return
      switch (a.do) {
        case 'forward':
          return wc.navigationHistory.goForward()
        case 'stop':
          return wc.stop()
        case 'hardReload':
          return wc.reloadIgnoringCache()
        case 'find':
          return runtime.find(wc, a)
        case 'findEnd':
          return wc.stopFindInPage('keepSelection')
        case 'devtools':
          return runtime.openDevTools(p, a.to)
        case 'external':
          return runtime.openExternal(wc.getURL())
        case 'print':
          return wc.print({}, (_ok, why) => {
            if (why && why !== 'Print job canceled') console.error(`[pitter] Could not print: ${why}`)
          })
        case 'mute':
          return runtime.mute(p, a.on)
        case 'answer':
          return runtime.answerAsk(p, a)
        case 'passkey':
          return runtime.answerPasskey(p, a)
        case 'forgetSite':
          return p.owner === 'user' ? runtime.forgetSite(p) : undefined
        case 'trust':
          if (!p.cert) return
          runtime.trusted.add(`${p.cert.host} ${p.cert.fingerprint}`)
          return wc.reload()
        case 'view':
          return runtime.viewAs(p, a.id)
      }
    },
    display: (pageId, d) => {
      const p = runtime.pages.get(pageId)
      if (p?.owner !== 'user' || p.view.webContents.isDestroyed()) return
      p.view.webContents.setZoomFactor(d.zoom / 100)
      runtime.look(p, p.view.webContents.getURL(), d.scheme)
      if (p.fit === d.fit) return
      p.fit = d.fit
      runtime.fitWidth(p)
    },
    identify: () => {
      const base = baseAgent(runtime.agent, runtime.mode())
      for (const { ses } of runtime.sessions.values()) ses.setUserAgent(base)
      for (const p of runtime.pages.values()) {
        const wc = runtime.live(p.id)
        if (!wc) continue
        wc.setUserAgent(base)
        if (p.owner === 'user') runtime.look(p, wc.getURL(), p.emulation.scheme)
      }
    },
    icon: (url, at) => {
      // The profile that visited a history entry is unknown. Do not send logins.
      const jar = at ? jarOf(at.profile, at.via) : ME
      const key = `${at ? jar : ''} ${url}`
      let icon = runtime.icons.get(key)
      if (!icon) {
        runtime.icons.set(key, (icon = runtime.fetchIcon(url, jar, !!at)))
        // What was not downloaded is downloaded again next time.
        icon.then((x) => x ?? runtime.icons.delete(key)).catch(() => runtime.icons.delete(key))
        if (runtime.icons.size > ICONS_KEPT) runtime.icons.delete(runtime.icons.keys().next().value!)
      }
      return icon
    },
    clearData: async (profile) => {
      const clear = async (jar: string) => {
        // For devices not opened this time there is only a file.
        if (jar.includes(AT) && !runtime.sessions.has(jar)) return rmSync(runtime.loginFile(jar), { force: true })
        const login = runtime.loginOf(jar)
        await login.ready()
        login.storage = {}
        runtime.visited(jar).clear()
        const ses = runtime.sessionOf(jar, 'user')
        const kept = runtime.ext.originsOf(runtime.profileOf(jar))
        await Promise.all([
          // Extension storage and registrations are not site data.
          kept.length ? ses.clearData({ excludeOrigins: kept }) : ses.clearStorageData(),
          ses.clearCache(),
          ses.clearAuthCache(),
        ])
        const route = runtime.proxies.get(ses)
        if (route) await runtime.signIn(ses, route)
        login.touch()
        for (const p of runtime.pages.values()) if (p.jar === jar) runtime.live(p.id)?.reload()
      }
      await Promise.all(runtime.jarsOf(profile).map(clear))
    },
    addCookies: async (cookies, profile) => {
      const jar = jarOf(profile)
      // Insert even while saved logins are being restored. Restoring does not overwrite existing cookies.
      await runtime.loginOf(jar).ready()
      const n = await writeCookies(runtime.sessionOf(jar, 'user'), cookies)
      runtime.loginOf(jar).touch()
      return n
    },
    addPasswords: (rows, profile) => runtime.passwords.merge(rows, jarOf(profile)),
    dropProfile: async (profile) => {
      const drop = async (jar: string) => {
        runtime.logins.get(jar)?.stop()
        runtime.logins.delete(jar)
        runtime.states.delete(jar)
        runtime.origins.delete(jar)
        const known = runtime.sessions.get(jar)
        runtime.sessions.delete(jar)
        runtime.routes.delete(jar)
        for (const item of known?.items ?? []) item.cancel()
        rmSync(runtime.loginFile(jar), { force: true })
        if (known) await Promise.all([known.ses.clearStorageData(), known.ses.clearCache(), known.ses.clearAuthCache()])
      }
      runtime.passwords.drop(jarOf(profile))
      await runtime.ext.drop(profile)
      await Promise.all(runtime.jarsOf(profile).map(drop))
    },
  }
}
