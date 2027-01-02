import { UnityAction, type UnityStudioBridge } from '@pitter/protocol'
import { randomBytes } from 'node:crypto'
import type { Context, Hono } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import type { DeviceProof } from '../remote/proofs.js'
import type { RemoteAccess } from '../remote/remote.js'

function grants(ttl: number) {
  const keys = new Map<string, { device: string; expires: number }>()
  return {
    issue(device: string) {
      const key = randomBytes(32).toString('hex')
      for (const [id, g] of keys) if (g.expires <= Date.now()) keys.delete(id)
      if (keys.size >= 256) keys.delete(keys.keys().next().value!)
      keys.set(key, { device, expires: Date.now() + ttl * 1000 })
      return key
    },
    read(key: string, consume = false) {
      const grant = keys.get(key)
      if (consume) keys.delete(key)
      return grant && grant.expires > Date.now() ? grant.device : undefined
    },
  }
}

// The device bearer stays in native storage. Only the initial document receives a single-use header.
export function studioAccess(remote: Pick<RemoteAccess, 'verify' | 'list'>) {
  const tickets = grants(30),
    sessions = grants(1800)
  const cookie = 'pitter_studio'
  return {
    mount(app: Hono, proof: (c: Context) => Promise<DeviceProof | undefined>) {
      app.post('/api/v1/video/studio-ticket', async (c) => {
        const bearer = /^Bearer (\S+)$/.exec(c.req.header('authorization') ?? '')?.[1]
        const signed = bearer && !c.req.header('origin') ? await proof(c) : undefined
        const device = signed && remote.verify(bearer, signed.jkt)
        if (!device || !signed.use()) return c.json({ code: 'unauthorized' }, 401)
        c.header('Cache-Control', 'no-store')
        return c.json({ ticket: tickets.issue(device.id) })
      })
      app.get('/studio', async (c, next) => {
        c.header('Cache-Control', 'no-store')
        const key = c.req.header('X-Pitter-Studio')
        if (key !== undefined) {
          const device = tickets.read(key, true)
          if (!device || !remote.list().some((d) => d.id === device)) return c.json({ code: 'unauthorized' }, 401)
          setCookie(c, cookie, sessions.issue(device), {
            secure: true,
            httpOnly: true,
            sameSite: 'Strict',
            path: '/api/v1/',
            maxAge: 1800,
          })
        }
        await next()
      })
    },
    async authorized(c: Context) {
      if (c.req.header('authorization') !== undefined) return false
      const { path, method } = c.req
      const read =
        method === 'GET' &&
        /^\/api\/v1\/(video\/(status|jobs|unity|jobs\/[^/]+\/cues)|scenes(\/kit|\/[^/]+\/source)?)$/.test(path)
      const preview = method === 'POST' && path === '/api/v1/video/studio'
      if (!read && !preview) return false
      const id = sessions.read(getCookie(c, cookie) ?? '')
      if (!id || !remote.list().some((d) => d.id === id)) return false
      if (read) return true
      const body = await c.req.json<{ action?: unknown }>().catch(() => null)
      return typeof body?.action === 'string' && ['recent', 'open', 'poll', 'preview'].includes(body.action)
    },
  }
}

export function mountUnityStudio(app: Hono, invoke?: UnityStudioBridge) {
  const path = '/api/v1/video/unity'
  app.get(path, (c) => c.json({ available: !!invoke }))
  app.post(path, async (c) => {
    const action = UnityAction.safeParse((await c.req.json<{ action?: unknown }>().catch(() => null))?.action)
    if (!invoke || !action.success) return c.json({ code: 'bad_request' }, 400)
    try {
      return c.json(await invoke(action.data))
    } catch {
      return c.json({ code: 'unity_failed' }, 500)
    }
  })
}
