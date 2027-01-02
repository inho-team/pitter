import { tokenBox } from './token-box.js'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { DaemonLinks } from '../src/hosts/daemon-links.js'
import { retireAccess } from '../src/storage/upgrade-owner.js'
import { openStore } from '../src/storage/store.js'
import { fakeDaemon } from './fake-daemon.js'
import { startTestServer } from './helpers.js'

const until = (f: () => void) => vi.waitFor(f, { timeout: 5000, interval: 10 })

test('startup and shutdown do not wait for saved daemon and tunnel logins', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'pitter-login-'))
  const store = openStore(dataDir)
  // Complete the one-time upgrade before saving current device registrations.
  retireAccess(store)
  const sealed = (name: string) => ({ sealed: Buffer.from(name).toString('base64') })
  store.daemons.save('one', { hostId: 'one', address: '127.0.0.1', port: 1, token: sealed('daemon') }, 1)
  store.setSetting('cloudflare.token', sealed('tunnel'))
  store.close()
  const opened: string[] = []
  let closed = false
  const prompt = Promise.withResolvers<void>()
  const finished = startTestServer({
    dataDir,
    secrets: {
      ...tokenBox,
      open: async (bytes) => {
        const label = bytes.toString()
        if (label !== 'daemon' && label !== 'tunnel') return tokenBox.open(bytes)
        opened.push(label)
        await prompt.promise
        throw Error('cancelled')
      },
    },
  }).then(async ({ server, auth }) => {
    try {
      expect((await fetch(server.url + '/api/v1/hosts', { headers: auth })).ok).toBe(true)
    } finally {
      await server.close()
      closed = true
    }
  })
  try {
    await until(() => expect(closed).toBe(true))
    expect(opened).toEqual(expect.arrayContaining(['daemon', 'tunnel']))
  } finally {
    prompt.resolve()
    await finished
  }
}, 15000)

async function setup() {
  const daemon = await fakeDaemon()
  const store = openStore(mkdtempSync(join(tmpdir(), 'krill-links-')))
  const logs: string[] = []
  const links = () => {
    const l = new DaemonLinks(store, (line) => logs.push(line), undefined, undefined, tokenBox)
    onTestFinished(() => l.stop())
    return l
  }
  onTestFinished(async () => {
    await daemon.stop()
    store.close()
  })
  return { daemon, store, logs, links }
}

test('registers with a code and attaches again after a server restart', async () => {
  const { daemon, logs, links, store } = await setup()
  const first = links()
  await first.link('h1', daemon.codeText())
  await until(() => expect(first.get('h1')?.state).toBe('connected'))
  expect(first.get('h2')).toBeUndefined()
  expect(JSON.stringify(store.daemons.list())).not.toContain(daemon.state.token)
  first.stop()
  const second = links()
  await second.start()
  await until(() => expect(second.get('h1')?.state).toBe('connected'))
  for (const secret of [daemon.state.code, daemon.state.token]) expect(logs.join()).not.toContain(secret)
})

test('sends neither the code nor the token to an address outside the tailnet', async () => {
  const { daemon, links } = await setup()
  const l = links()
  for (const address of ['192.168.0.2', '8.8.8.8', '100.63.0.1', '100.128.0.1', '10.0.0.1'])
    await expect(l.link('h1', daemon.codeText(address))).rejects.toMatchObject({ code: 'not_tailnet' })
  await expect(l.link('h1', 'invalid://code')).rejects.toMatchObject({ code: 'bad_code' })
})

test('gives the reason when the code is wrong or the daemon is off, and leaves the previous connection alone', async () => {
  const { daemon, links } = await setup()
  const l = links()
  await l.link('h1', daemon.codeText())
  const wrong = daemon.codeText().replace(daemon.state.code, 'other')
  await expect(l.link('h1', wrong)).rejects.toMatchObject({ code: 'refused' })
  expect(l.get('h1')).toBeDefined()
  await daemon.stop()
  await expect(l.link('h1', daemon.codeText())).rejects.toMatchObject({ code: 'unreachable' })
})

test("removing the connection also revokes the daemon's token, even when the daemon is off", async () => {
  const { daemon, store, links } = await setup()
  const l = links()
  await l.link('h1', daemon.codeText())
  await l.unlink('h1')
  expect(daemon.state.token).toBe('revoked')
  expect(l.get('h1')).toBeUndefined()
  expect(store.daemons.list()).toEqual([])
  daemon.state.token = 'again'
  await l.link('h1', daemon.codeText())
  await daemon.stop()
  await l.unlink('h1')
  expect(store.daemons.list()).toEqual([])
})

test('connecting through the local window API shows in the device state, and unlinking revokes its token', async () => {
  const daemon = await fakeDaemon()
  const { server, auth, logs } = await startTestServer()
  onTestFinished(async () => {
    await server.close()
    await daemon.stop()
  })
  const api = (path: string, init: RequestInit = {}) => fetch(`${server.url}/api/v1${path}`, { ...init, headers: auth })
  const [host] = (await (await api('/hosts')).json()) as [{ id: string }]
  const put = (id: string, code: string) =>
    api(`/hosts/${id}/daemon`, { method: 'PUT', body: JSON.stringify({ code }) })
  expect((await put('missing', daemon.codeText())).status).toBe(404)
  const bad = await put(host.id, 'krill-daemon://1.1.1.1:1/secret-code')
  expect(bad.status).toBe(400)
  const body = await bad.text()
  expect(JSON.parse(body)).toMatchObject({ code: 'daemon_not_tailnet' })
  expect(body).not.toContain('secret-code')
  expect((await put(host.id, daemon.codeText())).status).toBe(200)
  await vi.waitFor(async () => {
    const [h] = (await (await api('/hosts')).json()) as object[]
    expect(h).toMatchObject({ daemon: { state: 'connected' } })
  })
  expect((await api(`/hosts/${host.id}/daemon`, { method: 'DELETE' })).status).toBe(200)
  await until(() => expect(daemon.state.token).toBe('revoked'))
  expect(logs.join()).not.toContain('good-token')
})

const SCREEN = { platform: 'darwin', screen: { enabled: false } }

test('only local activation enables sharing, but remote clients can stop it', async () => {
  const daemon = await fakeDaemon(SCREEN)
  const { server, auth, logs } = await startTestServer()
  onTestFinished(async () => {
    await server.close()
    await daemon.stop()
  })
  const api = (path: string, init: RequestInit = {}) => fetch(`${server.url}/api/v1${path}`, { ...init, headers: auth })
  const [host] = (await (await api('/hosts')).json()) as [{ id: string }]
  await api(`/hosts/${host.id}/daemon`, { method: 'PUT', body: JSON.stringify({ code: daemon.codeText() }) })
  const daemonOf = async () => ((await (await api('/hosts')).json()) as { daemon?: object }[])[0]!.daemon
  await vi.waitFor(async () =>
    expect(await daemonOf()).toMatchObject({ state: 'connected', screen: { enabled: false } }),
  )
  const put = (body: string) => api(`/hosts/${host.id}/daemon/screen`, { method: 'PUT', body })
  expect((await put('{"enabled":"on"}')).status).toBe(400)
  expect(daemon.screenPuts).toEqual([])
  expect((await put('{"enabled":true}')).status).toBe(400)
  expect(daemon.screenPuts).toEqual([])
  daemon.send({ type: 'screen', screen: { enabled: true } })
  await vi.waitFor(async () => expect(await daemonOf()).toMatchObject({ screen: { enabled: true } }))
  expect((await put('{"enabled":false}')).status).toBe(200)
  expect(daemon.screenPuts).toEqual([{ enabled: false }])
  expect(await daemonOf()).toMatchObject({ terminals: false })
  expect((await api('/hosts/missing/daemon/screen', { method: 'PUT', body: '{"enabled":true}' })).status).toBe(404)
  expect(logs.join()).not.toContain('good-token')
})

test('when the daemon cannot be reached, keeps the screen state and gives daemon_screen_failed', async () => {
  const daemon = await fakeDaemon(SCREEN)
  const { server, auth } = await startTestServer()
  onTestFinished(async () => {
    await server.close()
    await daemon.stop()
  })
  const api = (path: string, init: RequestInit = {}) => fetch(`${server.url}/api/v1${path}`, { ...init, headers: auth })
  const [host] = (await (await api('/hosts')).json()) as [{ id: string }]
  await api(`/hosts/${host.id}/daemon`, { method: 'PUT', body: JSON.stringify({ code: daemon.codeText() }) })
  const daemonOf = async () => ((await (await api('/hosts')).json()) as { daemon?: object }[])[0]!.daemon
  await vi.waitFor(async () => expect(await daemonOf()).toMatchObject({ screen: { enabled: false } }))
  const put = () => api(`/hosts/${host.id}/daemon/screen`, { method: 'PUT', body: '{"enabled":false}' })
  // The same whether the daemon refuses or cannot be reached at all.
  daemon.state.screenStatus = 503
  let res = await put()
  expect(res.status).toBe(400)
  expect(await res.json()).toMatchObject({ code: 'daemon_screen_failed' })
  daemon.state.screenStatus = 200
  await daemon.stop()
  res = await put()
  expect(res.status).toBe(400)
  expect(await res.json()).toMatchObject({ code: 'daemon_screen_failed' })
  expect(await daemonOf()).toMatchObject({ screen: { enabled: false } })
})

test('a failed daemon migration preserves the original, retries and binds ciphertext to the host', async () => {
  const { store, logs, daemon } = await setup()
  const box = { ...tokenBox }
  const d = new DaemonLinks(store, (line) => logs.push(line), undefined, undefined, box)
  const row = { hostId: 'h1', address: '127.0.0.1', port: daemon.port, token: daemon.state.token }
  store.daemons.save('h1', row, 1)
  try {
    box.seal = async () => {
      throw Error(row.token)
    }
    await d.start()
    expect(store.daemons.list()).toEqual([row])
    expect(logs.join()).not.toContain(row.token)
    d.stop()
    box.seal = tokenBox.seal
    const write = vi.spyOn(store.daemons, 'save').mockImplementationOnce(() => {
      throw Error(row.token)
    })
    await d.start()
    write.mockRestore()
    expect(store.daemons.list()).toEqual([row])
    expect(d.get('h1')).toBeUndefined()
    expect(logs.join()).not.toContain(row.token)
    await d.start()
    await until(() => expect(d.get('h1')?.state).toBe('connected'))
    const saved = store.daemons.list()[0]
    expect(saved).toMatchObject({ token: { sealed: expect.any(String) } })
    expect(JSON.stringify(saved)).not.toContain(row.token)
    await expect(d.reseal(async () => Buffer.from('bad'))).rejects.toThrow()
    expect(store.daemons.list()).toEqual([saved])
    d.stop()
    if (!saved || typeof saved !== 'object') throw Error('Expected a daemon record')
    store.daemons.save('h2', { ...saved, hostId: 'h2' }, 2)
    await d.start()
    expect(d.get('h2')).toBeUndefined()
  } finally {
    d.stop()
  }
})

test('a late keychain reply cannot reconnect a stopped daemon', async () => {
  const { store, daemon, links } = await setup()
  const first = links()
  await first.link('h1', daemon.codeText())
  first.stop()
  const wait = Promise.withResolvers<void>()
  const open = vi.fn(async (bytes: Buffer) => {
    await wait.promise
    return tokenBox.open(bytes)
  })
  const next = new DaemonLinks(store, vi.fn(), undefined, undefined, { ...tokenBox, open })
  const pending = next.start()
  next.stop()
  wait.resolve()
  await pending
  expect(open).toHaveBeenCalledOnce()
  expect(next.get('h1')).toBeUndefined()
})

test('stopping during key rotation preserves the saved login and does not reconnect', async () => {
  const { store, daemon, links } = await setup()
  const d = links()
  await d.link('h1', daemon.codeText())
  const before = store.daemons.list()
  const wait = Promise.withResolvers<void>()
  const rotation = d.reseal(async (data) => {
    await wait.promise
    return data
  })
  d.stop()
  wait.resolve()
  await expect(rotation).rejects.toThrow()
  expect(d.get('h1')).toBeUndefined()
  expect(store.daemons.list()).toEqual(before)
  await d.start()
  await until(() => expect(d.get('h1')?.state).toBe('connected'))
})

test('new daemon links without secure storage never write a plaintext token', async () => {
  const { store, daemon } = await setup()
  const d = new DaemonLinks(store, vi.fn())
  try {
    await d.link('session', daemon.codeText())
    await until(() => expect(d.get('session')?.state).toBe('connected'))
    expect(store.daemons.list()).toEqual([])
  } finally {
    d.stop()
  }
})
test('a daemon sealed under the previous key reconnects after rotation', async () => {
  const { store, daemon, links } = await setup()
  const original = links()
  await original.link('h1', daemon.codeText())
  original.stop()
  const nextBox = {
    seal: async (text: string) => Buffer.from('new' + text),
    open: async (data: Buffer) => data.toString().slice(3),
  }
  const next = new DaemonLinks(store, vi.fn(), undefined, undefined, nextBox)
  try {
    await next.start()
    expect(next.get('h1')).toBeUndefined()
    await next.reseal(async (data) => nextBox.seal(await tokenBox.open(data)))
    await until(() => expect(next.get('h1')?.state).toBe('connected'))
    next.stop()
    await next.start()
    await until(() => expect(next.get('h1')?.state).toBe('connected'))
  } finally {
    next.stop()
  }
})
