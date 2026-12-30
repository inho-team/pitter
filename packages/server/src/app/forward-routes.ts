import { CliForwardRequest } from '@pitter/protocol'
import type { Hono } from 'hono'
import type { CliLookup } from '../callers/cli-lookup.js'
import { Forwards } from '../browser/forward.js'
import { BrowserRoutes } from '../browser/browser-route.js'
import type { HostsService } from '../hosts/hosts-service.js'
import type { OrcaDeps } from '../orca/orca-deps.js'

export function deviceRoutes(hosts: HostsService, deps: OrcaDeps, ports: () => number[]) {
  const routing = {
    remote: (id: string) => hosts.summaries().some((h) => h.id === id && h.isLocal === false),
    open: (id: string) => deps.openTunnel(hosts.connection(id)),
  }
  const forwards = new Forwards({ ...routing, blocked: (p) => ports().includes(p) || (p >= 47800 && p <= 47804) })
  hosts.on('hosts', () => forwards.revoke())
  return { browserRoutes: new BrowserRoutes(routing), forwards }
}

/** Mounted only behind local CLI authentication. The response stream owns the listener. */
export function mountForwards(app: Hono, lookup: CliLookup, forwards: Forwards) {
  app.get('/forwards', (c) => c.json({ forwards: forwards.list() }))
  app.post('/forwards', async (c) => {
    const parsed = CliForwardRequest.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ code: 'bad_request', message: 'Invalid device, port or lifetime.' }, 400)
    let lease
    try {
      const [device] = lookup.pick(parsed.data.host)
      if (!device || device.isLocal) throw new Error()
      lease = await forwards.start({ ...parsed.data, host: device.id })
    } catch {
      return c.json(
        { code: 'bad_request', message: 'Choose a registered remote device and an available, non-Pitter port.' },
        400,
      )
    }
    const { first, ended, stop } = lease
    const signal = c.req.raw.signal
    if (signal.aborted) {
      await stop()
      return c.body(null, 400)
    }
    const abort = () => void stop()
    signal.addEventListener('abort', abort, { once: true })
    let cancelled = false
    const stream = new ReadableStream<Uint8Array>({
      start(out) {
        out.enqueue(new TextEncoder().encode(JSON.stringify(first) + '\n'))
        // Keep the CLI's fetch body alive for leases longer than its idle timeout.
        const beat = setInterval(() => {
          if (!cancelled) out.enqueue(new Uint8Array([10]))
        }, 15000)
        void ended.then(() => {
          clearInterval(beat)
          signal.removeEventListener('abort', abort)
          if (!cancelled) out.close()
        })
      },
      cancel() {
        cancelled = true
        return stop()
      },
    })
    return c.body(stream, 200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' })
  })
}
