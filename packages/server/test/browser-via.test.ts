import { expect, test } from 'vitest'
import { BrowserService } from '../src/browser/browser.js'
import { fakeBrowser } from './fake-browser.js'

// localhost of a remote worktree opens on that device.
function rig(settings = new Map<string, unknown>()) {
  const fake = fakeBrowser()
  const service = new BrowserService({
    store: {
      getSetting: <T>(k: string, f: T) => (settings.get(k) as T) ?? f,
      setSetting: (k: string, v: unknown) => void settings.set(k, structuredClone(v)),
    },
    host: fake.host,
    pitterPorts: () => [47800],
    routes: {
      remote: (id) => id === 'h2' || id === 'h3',
      at: async () => ({ port: 1, user: 'u', password: 'p', failed: () => undefined }),
    },
  })
  const page = (id = 'me-p1') => service.snapshot().pages.find((p) => p.id === id)
  return { fake, service, settings, page }
}

test('only localhost opened from a worktree on another device opens on that device', () => {
  const t = rig()
  t.service.openMine('localhost:3000', { host: 'h2' })
  t.service.openMine('http://0.0.0.0:3000/a', { host: 'h2' })
  t.service.openMine('https://a.example/', { host: 'h2' })
  t.service.openMine('localhost:3000', { host: 'h1' })
  expect(t.fake.calls).toEqual([
    'open me-p1 user http://localhost:3000/ via h2',
    'open me-p2 user http://localhost:3000/a via h2',
    'open me-p3 user https://a.example/',
    'open me-p4 user http://localhost:3000/',
  ])
})

test("even Pitter's port number opens on another device, because there it belongs to that device", () => {
  const t = rig()
  t.service.openMine('localhost:47800', { host: 'h2' })
  expect(() => t.service.openMine('localhost:47800', { host: 'h1' })).toThrow(/port/i)
  expect(t.fake.events.allows('http://localhost:47800/x', true)).toBe(true)
  expect(t.fake.events.allows('http://localhost:47800/x')).toBe(false)
  // A request that does not go through a device is still blocked.
  expect(t.fake.events.allows('http://my-mac.local:47800/x', true)).toBe(false)
})

test('recreates the page when the address bar enters or leaves localhost', () => {
  const t = rig()
  t.service.openMine('https://a.example/', { host: 'h2' })
  t.fake.calls.length = 0
  t.service.navigate('me-p1', 'localhost:3000', true, 'h2')
  expect(t.fake.calls).toEqual(['close me-p1', 'open me-p1 user http://localhost:3000/ via h2'])
  expect(t.page()?.via).toBe('h2')
  t.fake.calls.length = 0
  // Within localhost it stays on the device being viewed even when the worktree changes.
  t.service.navigate('me-p1', 'localhost:4000', true, 'h3')
  expect(t.fake.calls).toEqual(['navigate me-p1 http://localhost:4000/'])
  t.fake.calls.length = 0
  t.service.navigate('me-p1', 'https://b.example/', true, 'h2')
  expect(t.fake.calls).toEqual(['close me-p1', 'open me-p1 user https://b.example/'])
  expect(t.page()?.via).toBeUndefined()
})

test('choosing this computer does not go back while within localhost', async () => {
  const t = rig()
  t.service.openMine('localhost:3000', { host: 'h2' })
  await t.service.act('me-p1', { do: 'via', host: null })
  expect(t.fake.calls.at(-1)).toBe('open me-p1 user http://localhost:3000/')
  t.service.navigate('me-p1', 'localhost:3000/b', true, 'h2')
  expect(t.page()?.via).toBeUndefined()
  await t.service.act('me-p1', { do: 'via', host: 'h2' })
  expect(t.page()?.via).toBe('h2')
  t.service.navigate('me-p1', 'https://a.example/', true)
  await expect(t.service.act('me-p1', { do: 'via', host: 'h2' })).rejects.toThrow(/device/i)
})

test('a page that moved to another site to log in is read again in that session', () => {
  const t = rig()
  t.service.openMine('localhost:3000', { host: 'h2' })
  t.fake.events.state('me-p1', { url: 'https://login.example/' })
  t.fake.calls.length = 0
  t.service.navigate('me-p1', 'https://login.example/')
  expect(t.fake.calls).toEqual(['navigate me-p1 https://login.example/'])
})

test('a new window follows the device of the page that opened it, and an outside link opened in a new tab opens on this computer', async () => {
  const t = rig()
  t.service.openMine('localhost:3000', { host: 'h2' })
  const id = t.fake.events.popup('me-p1', 'https://login.example/', false)!
  expect(t.page(id)?.via).toBe('h2')
  t.fake.events.openFrom('me-p1', { url: 'http://localhost:4000/' }, false)
  t.fake.events.openFrom('me-p1', { url: 'https://a.example/' }, false)
  expect(t.fake.calls.slice(-2)).toEqual([
    'open me-p3 user http://localhost:4000/ via h2',
    'open me-p4 user https://a.example/',
  ])
  t.fake.events.state('me-p1', { icon: 'http://localhost:3000/i.png' })
  await t.service.icon('http://localhost:3000/i.png')
  expect(t.fake.calls.at(-1)).toBe('icon http://localhost:3000/i.png via h2')
})

test('the device stays after an app restart or after restoring a closed tab', () => {
  const t = rig()
  t.service.openMine('localhost:47800', { host: 'h2' })
  const again = rig(t.settings)
  expect(again.page()).toMatchObject({ via: 'h2', sleeping: true })
  again.service.reload('me-p1')
  expect(again.fake.calls.at(-1)).toBe('open me-p1 user http://localhost:47800/ via h2')
  again.service.closePage('me-p1')
  expect(again.service.reopen()).toMatchObject({ via: 'h2' })
})

test('only a user in control can reroute an agent page, without moving sibling pages', async () => {
  const { service, fake } = rig()
  const space = service.createSpace('temporary').id
  const { id } = service.openPage(space, 'http://localhost:5173/a')
  service.openPage(space, 'http://localhost:8000')
  const switchTo = (host: string | null) => service.act(id, { do: 'via', host })
  await expect(switchTo('h2')).rejects.toThrow()
  service.setControl(space, 'remote')
  await switchTo('h2')
  expect(service.pagesOf(space).map((p) => p.via)).toEqual(['h2', undefined])
  expect(fake.calls.at(-1)).toContain('http://localhost:5173/a via h2')
  await expect(switchTo('missing')).rejects.toThrow()
  await switchTo(null)
  expect(service.pagesOf(space)[0]?.via).toBeUndefined()
})

test('phone routes require remote control or a loan and validate explicit localhost navigation', async () => {
  const { Hono } = await import('hono')
  const { mountBrowserRoutes } = await import('../src/browser/browser-routes.js')
  const { service } = rig()
  const app = new Hono()
  const space = service.createSpace('mock').id
  const page = service.openPage(space, 'http://localhost:5173').id
  service.setControl(space, 'remote')
  const { BrowserError } = await import('../src/browser/browser-url.js')
  let remote = false
  const deny = () => {
    throw new BrowserError('page_closed', 'Not controlled')
  }
  mountBrowserRoutes(
    app,
    service,
    {
      onlyRemote: () => {
        if (!remote) deny()
      },
    } as never,
    { phone: { deviceOf: () => 'phone', lent: { only: deny } as never } },
  )
  const post = async (id: string, action: string, body: object) =>
    (await app.request('/api/v1/browser/pages/' + id + '/' + action, { method: 'POST', body: JSON.stringify(body) }))
      .status
  const via = { do: 'via', host: 'h2' }
  expect(await post(page, 'act', via)).toBe(404)
  expect(await post(service.openMine('localhost:5173').id, 'act', via)).toBe(404)
  remote = true
  expect(await post(page, 'act', via)).toBe(200)
  expect(service.pagesOf(space)[0]?.via).toBe('h2')
  expect(await post(page, 'navigate', { url: 'localhost:3000', host: 'h3' })).toBe(200)
  expect(service.pagesOf(space)[0]?.via).toBe('h3')
  for (const [url, host] of [
    ['localhost:47800', 'h2'],
    ['https://unit.invalid', 'h2'],
    ['localhost:3000', 'unknown'],
  ])
    expect(await post(page, 'navigate', { url, host })).toBe(400)
  expect(await post(page, 'act', { do: 'via', host: null })).toBe(200)
  expect(service.pagesOf(space)[0]?.via).toBeUndefined()
})
