import { ROUTE_HEADER, type RouteFailure, type RouteProxy } from '@pitter/server'
import { type Session, net } from 'electron'
import { readdirSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import { type Page, jarOf, AT, TUNNEL_FAILED, type HostState, type HostRuntime } from './contracts.js'

export function createRoutes(state: HostState, host: () => HostRuntime) {
  /**
   * Only requests to localhost go to that device; the rest leave directly from this computer.
   * `<-loopback>` takes loopback and link-local back out of `*`, and the last two restore link-local (same as orca).
   */
  const takeRoute = async (ses: Session, via: string): Promise<RouteProxy> => {
    if (!state.events) throw new Error('Not connected yet.')
    const route = await state.events.route(via)
    await ses.setProxy({
      mode: 'fixed_servers',
      proxyRules: `http://127.0.0.1:${route.port}`,
      proxyBypassRules: '*,<-loopback>,169.254.0.0/16,fe80::/10',
    })
    await ses.closeAllConnections()
    await signIn(ses, route)
    proxies.set(ses, route)
    // A failure raised by the proxy itself reaches the page as a dropped request, not a response.
    ses.webRequest.onHeadersReceived((d, done) => {
      const failed = Object.entries(d.responseHeaders ?? {}).find(([k]) => k.toLowerCase() === ROUTE_HEADER)
      const p = failed && d.resourceType === 'mainFrame' && host().pageOf(d.webContents ?? null)
      if (p) p.unrouted = failed[1][0] as RouteFailure
      done({ cancel: !!failed })
    })
    return route
  }
  /** Puts the proxy password into the session. If the request does not go through the proxy, a different response comes and this fails. */
  const signIn = (ses: Session, route: RouteProxy) =>
    new Promise<void>((resolve, reject) => {
      const req = net.request({ url: `http://127.0.0.1:${route.port}/`, session: ses })
      req.on('login', (auth, done) => (isRoute(auth, route) ? done(route.user, route.password) : done()))
      req.on('response', (r) => {
        r.on('data', () => {})
        if (r.statusCode === 204) resolve()
        else reject(new Error(`Could not open the route to the device: ${r.statusCode}`))
      })
      req.on('error', reject)
      req.end()
    })
  const isRoute = (auth: { isProxy: boolean; host: string; port: number }, route: RouteProxy | undefined) =>
    auth.isProxy && auth.host === '127.0.0.1' && auth.port === route?.port
  /** For each place cookies are kept, the device whose localhost it opens. */
  const vias = new Map<string, string>()
  const routes = new Map<string, Promise<RouteProxy>>()
  const proxies = new WeakMap<Session, RouteProxy>()
  /** If the page could not open because of the route to another device, the reason. */
  const unrouted = (p: Page, code: number): RouteFailure | undefined => {
    const why = p.unrouted
    delete p.unrouted
    const route = proxies.get(p.view.webContents.session)
    return route && code === TUNNEL_FAILED ? (route.failed() ?? 'refused') : why
  }
  /** Every place one profile uses: this computer's, and the separate one for each device. */
  const jarsOf = (profile?: string): string[] => {
    const base = jarOf(profile)
    const file = `${basename(host().loginFile(base))}${AT}`
    const saved = (() => {
      try {
        return readdirSync(dirname(state.opts.loginFile))
      } catch {
        return []
      }
    })()
    const others = [
      ...saved.filter((n) => n.startsWith(file)).map((n) => `${base}${n.slice(file.length - AT.length)}`),
      ...[...host().sessions.keys()].filter((j) => j.startsWith(`${base}${AT}`)),
    ]
    return [base, ...new Set(others)]
  }

  return { takeRoute, signIn, isRoute, vias, routes, proxies, unrouted, jarsOf }
}
