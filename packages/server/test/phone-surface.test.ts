import { Hono } from 'hono'
import { expect, onTestFinished, test, vi } from 'vitest'
import { listedOnly, phoneRoutes, routeName } from '../src/app/phone-surface.js'
import { pair, start } from './external-fixture.js'
import { mountedRoutes } from './parity-routes.js'
import { phoneFetch } from './socket-ticket.js'

async function phone() {
  const t = await start()
  const ext = `http://127.0.0.1:${(await t.enable()).port}`
  const { cookie } = await pair(t, ext)
  const call = (path: string, method = 'GET') =>
    phoneFetch(ext + path, {
      method,
      headers: { cookie, 'content-type': 'application/json' },
      ...(method === 'GET' ? {} : { body: '{}' }),
    })
  return { call }
}

test('phone-surface.json lists exactly the routes that a phone can reach', async () => {
  const mounted = (await mountedRoutes()).filter((r) => r.at === 'phone').map(routeName)
  const now = new Set(mounted.filter((name) => name !== undefined))
  // If collection breaks, both lists could shrink together.
  expect(now).toContain('GET /api/v1/hosts')
  // A new route here opens something to every paired phone. Add it to src/app/phone-surface.json only if that is meant.
  expect([...now].filter((name) => !Object.hasOwn(phoneRoutes, name))).toEqual([])
  expect(Object.keys(phoneRoutes).filter((name) => !now.has(name))).toEqual([])
  for (const [name, access] of Object.entries(phoneRoutes))
    expect(name.startsWith('ALL ') ? ['check'] : ['open', 'admin'], name).toContain(access)
})

test('every admin route refuses a phone that has not opened the lock', async () => {
  const { call } = await phone()
  const admin = Object.keys(phoneRoutes).filter((name) => phoneRoutes[name] === 'admin')
  expect(admin).toContain('POST /api/v1/hosts/daemon')
  for (const name of admin) {
    const [method, path] = name.split(' ') as [string, string]
    const answer = await call(path.replace(/:\w+/g, 'x'), method)
    expect([name, answer.status, ((await answer.json()) as { code: string }).code]).toEqual([name, 403, 'locked'])
  }
})

test('a phone cannot reach a route that is missing from the list', async () => {
  const { call } = await phone()
  expect((await call('/api/v1/hosts')).status).toBe(200)
  const name = 'GET /api/v1/hosts'
  const access = phoneRoutes[name]!
  delete phoneRoutes[name]
  onTestFinished(() => {
    phoneRoutes[name] = access
  })
  const refused = await call('/api/v1/hosts')
  expect([refused.status, await refused.json()]).toEqual([403, expect.objectContaining({ code: 'forbidden' })])
  expect((await call('/api/v1/whoami')).status).toBe(200)
})

test('a missing route does not run, whichever way it was added, and unknown paths stay unknown', async () => {
  const ran = vi.fn()
  const app = new Hono()
  app.use('*', listedOnly)
  app.post('/api/v1/new/:id', (c) => {
    ran()
    return c.text('ran')
  })
  app.all('/api/v1/any', (c) => {
    ran()
    return c.text('ran')
  })
  expect((await app.request('/api/v1/new/1', { method: 'POST' })).status).toBe(403)
  expect((await app.request('/api/v1/any')).status).toBe(403)
  expect(ran).not.toHaveBeenCalled()
  expect((await app.request('/api/v1/unknown')).status).toBe(404)
})
