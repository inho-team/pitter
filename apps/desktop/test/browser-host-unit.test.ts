import { writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { expect, test, vi } from 'vitest'
import { setup, site } from './host-fixture.js'
import { webContents } from 'electron'
import { jarOf, baseOf, CLOSE_READ_MS, type Opening } from '../src/browser-host/contracts.js'

async function closingTab() {
  const seal = vi.fn(async (_text: string) => Buffer.from('fixture'))
  const { api, runtime, p, wc } = setup('user', undefined, { seal, open: async () => '' })
  const ses: Partial<Electron.Session> = { cookies: Object.assign({} as Electron.Cookies, { get: async () => [] }) }
  runtime.sessions.set(p.jar, { ses: ses as Electron.Session, items: new Set() })
  const login = runtime.loginOf(p.jar)
  await login.ready()
  login.storage[site] = [['theme', 'old']]
  const read = Promise.withResolvers<unknown>()
  wc.executeJavaScriptInIsolatedWorld.mockReturnValueOnce(read.promise)
  api.close(p.id)
  expect(runtime.pages.has(p.id)).toBe(false)
  const flushing = api.flush()
  await setImmediate()
  return { seal, read, flushing, wc, runtime, ses }
}

test('quitting immediately after closing a tab saves its last storage read', async () => {
  const { seal, read, flushing, wc } = await closingTab()
  expect(seal).not.toHaveBeenCalled()
  read.resolve([['theme', 'new']])
  await flushing
  expect(wc.close).toHaveBeenCalledOnce()
  expect(JSON.parse(seal.mock.calls[0]![0]).storage[site]).toEqual([['theme', 'new']])
})

test('a frozen closing tab keeps the previous value at the existing close deadline', async () => {
  const { seal, flushing, wc } = await closingTab()
  await vi.advanceTimersByTimeAsync(CLOSE_READ_MS)
  await flushing
  expect(wc.close).toHaveBeenCalledOnce()
  expect(JSON.parse(seal.mock.calls[0]![0]).storage[site]).toEqual([['theme', 'old']])
})

test('a pending close does not delay a different profile or copy its storage', async () => {
  const { seal, read, flushing, runtime, ses } = await closingTab()
  const jar = jarOf('second')
  runtime.sessions.set(jar, { ses: ses as Electron.Session, items: new Set() })
  const other = runtime.loginOf(jar)
  await other.ready()
  const saved = other.flush()
  await setImmediate()
  expect(seal).toHaveBeenCalledOnce()
  expect(JSON.parse(seal.mock.calls[0]![0]).storage).toEqual({})
  read.resolve([['theme', 'new']])
  await Promise.all([saved, flushing])
  expect(other.storage).toEqual({})
})

test('concurrent media requests share one prompt and system denial still applies to remembered grants', async () => {
  const { p, runtime: r, events, systemMedia } = setup()
  const first = r.askMedia(p, ['camera'], site)
  const second = r.askMedia(p, ['camera'], site)
  expect(events.state).toHaveBeenCalledOnce()
  expect(p.ask?.view).toMatchObject({ kind: 'permission', what: ['camera'], from: site })
  r.settle(p, { ok: true })
  expect(await Promise.all([first, second])).toEqual([true, true])
  systemMedia.ask.mockResolvedValue(false)
  expect(await r.askMedia(p, ['camera'], site)).toBe(false)
  expect(r.answered('a', site, 'camera')).toBe(true)
  expect(r.answered('b', site, 'camera')).toBeUndefined()
  expect(r.answered('a', 'https://other.test', 'camera')).toBeUndefined()
  expect(await r.ask(p, ['unknown'], site)).toBe(false)
  expect(await r.ask(p, ['camera'], 'null')).toBe(false)
  p.placed = false
  expect(await r.ask(p, ['camera'], site)).toBe(false)
})

test('a document change invalidates queued permissions and old prompt answers', async () => {
  const { p, runtime: r, api } = setup()
  const first = r.ask(p, ['microphone'], site)
  const second = r.ask(p, ['camera'], site)
  const id = p.ask!.view.id
  api.act(p.id, { do: 'answer', id: 'stale', ok: true })
  expect(p.ask?.view.id).toBe(id)
  p.doc++
  api.act(p.id, { do: 'answer', id, ok: false, always: true })
  expect(await Promise.all([first, second])).toEqual([false, false])
  expect(p.ask).toBeUndefined()
  expect(r.answered('a', site, 'microphone')).toBe(false)
  expect(r.answered('a', site, 'camera')).toBeUndefined()
})

test('agent permissions are scoped to approved kinds and unanswered decisions are retried', async () => {
  const { p, runtime: r, events } = setup()
  events.permission.mockResolvedValueOnce(undefined).mockResolvedValueOnce(true)
  expect(await r.askForAgent(p, ['notifications'], site)).toBe(false)
  expect(await r.askForAgent(p, ['camera'], site)).toBe(false)
  expect(await r.askForAgent(p, ['camera'], site)).toBe(true)
  expect(await r.askForAgent(p, ['camera'], site)).toBe(true)
  expect(events.permission).toHaveBeenCalledTimes(2)
  expect(events.permission).toHaveBeenCalledWith(p.id, 'example.test', ['camera'])
})

test('lending preserves the original audio state and blocks local placement until return', () => {
  const { api, runtime: r, p, wc, stage, view, win } = setup('user')
  const box = { x: 5, y: 2, width: 100, height: 80 }
  api.lend(p.id, true)
  expect(p.placed).toBe(false)
  expect(stage.contentView.addChildView).toHaveBeenCalledWith(view)
  expect(wc.setAudioMuted).toHaveBeenLastCalledWith(true)
  api.resize(p.id, { width: 1800, height: 2400 })
  expect(view.setBounds).toHaveBeenLastCalledWith({ x: 0, y: 0, width: 1800, height: 2400 })
  api.place(p.id, box)
  expect(p.placed).toBe(false)
  api.lend(p.id, false)
  expect(wc.setAudioMuted).toHaveBeenLastCalledWith(false)
  expect(stage.hide).toHaveBeenCalledOnce()
  expect(r.sizes.has(p.id)).toBe(false)
  api.place(p.id, { ...box, width: NaN })
  expect(p.placed).toBe(false)
  api.place(p.id, box)
  expect(view.setBounds).toHaveBeenLastCalledWith({ x: 8, y: 3, width: 150, height: 120 })
  expect(win.contentView.addChildView).toHaveBeenCalledOnce()
  api.place(p.id, { ...box, width: 0 })
  expect(p.placed).toBe(false)
  expect(win.webContents.focus).toHaveBeenCalled()
})

test('taking and releasing an agent space changes placement, sizing and pending dialogs together', async () => {
  const { api, runtime: r, p, wc, view } = setup()
  p.placed = false
  expect(r.placeable(p.id)).toBeUndefined()
  api.control(p.spaceId, 'user')
  expect(r.placeable(p.id)).toBe(p)
  api.place(p.id, { x: 0, y: 0, width: 120, height: 80 })
  const asked = r.ask(p, ['geolocation'], site)
  api.control(p.spaceId, 'agent')
  expect(await asked).toBe(false)
  expect(p.placed).toBe(false)
  api.resize(p.spaceId, { width: 600, height: 400 })
  expect(view.setBounds).toHaveBeenLastCalledWith({ x: 0, y: 0, width: 600, height: 400 })
  expect(wc.setAudioMuted).toHaveBeenLastCalledWith(true)
  api.throttleAgent(p.id, true)
  expect(wc.setBackgroundThrottling).toHaveBeenLastCalledWith(true)
})

test('only the last address is loaded after the device route is ready', async () => {
  const { api, runtime: r, p, wc } = setup('user')
  const deferred = Promise.withResolvers<Awaited<ReturnType<typeof r.takeRoute>>>()
  r.routes.set(p.jar, deferred.promise)
  api.navigate(p.id, site + '/first')
  api.navigate(p.id, site + '/last')
  expect(wc.loadURL).not.toHaveBeenCalled()
  deferred.resolve({ port: 1, user: 'fixture', password: 'test', failed: () => undefined })
  await setImmediate()
  expect(wc.loadURL).toHaveBeenCalledExactlyOnceWith(site + '/last')
  expect(p.next).toBeUndefined()
})

test('profile jars combine saved and open devices without including other profiles', () => {
  const { runtime: r, dir, p } = setup()
  const jar = jarOf('work', 'device')
  expect(baseOf(jar)).toBe('me-work')
  expect(r.profileOf(jar)).toBeUndefined()
  writeFileSync(r.loginFile(jar), '')
  writeFileSync(join(dir, 'login-other-at-device'), '')
  const session = { ses: {} as Electron.Session, items: new Set<Electron.DownloadItem>() }
  r.sessions.set(jar, session)
  const open = jarOf('work', 'second')
  r.sessions.set(open, session)
  expect(r.jarsOf('work')).toEqual(['me-work', jar, open])
  p.unrouted = 'blocked'
  expect(r.unrouted(p, -1)).toBe('blocked')
  expect(r.unrouted(p, -1)).toBeUndefined()
})

test('clearing a profile removes offline device files and clears only the matching live session', async () => {
  const { api, runtime: r, p, wc } = setup('user')
  const offline = r.loginFile(jarOf(undefined, 'tablet'))
  const other = r.loginFile(jarOf('other', 'tablet'))
  writeFileSync(offline, 'old')
  writeFileSync(other, 'other')
  const clearStorageData = vi.fn()
  const ses: Partial<Electron.Session> = { clearStorageData, clearCache: vi.fn(), clearAuthCache: vi.fn() }
  r.sessions.set(p.jar, { ses: ses as Electron.Session, items: new Set() })
  r.visited(p.jar).add(site)
  r.visited('me-other').add(site)
  const login = r.loginOf(p.jar)
  login.storage[site] = [['name', 'value']]
  await api.clearData()
  expect(login.storage).toEqual({})
  expect(r.visited(p.jar).size).toBe(0)
  expect(r.visited('me-other')).toContain(site)
  expect(existsSync(offline)).toBe(false)
  expect(existsSync(other)).toBe(true)
  expect(clearStorageData).toHaveBeenCalledOnce()
  expect(wc.reload).toHaveBeenCalledOnce()
})

test('dropping a space cancels its transfers and forgets decisions without affecting similarly named spaces', async () => {
  const { api, runtime: r, p, events } = setup()
  events.permission.mockResolvedValue(true)
  await r.askForAgent(p, ['camera'], site)
  await r.askForAgent({ ...p, spaceId: 'aa' }, ['camera'], site)
  const cancel = vi.fn()
  const ses: Partial<Electron.Session> = { clearStorageData: vi.fn(), clearCache: vi.fn() }
  const item: Partial<Electron.DownloadItem> = { cancel }
  r.sessions.set(p.jar, { ses: ses as Electron.Session, items: new Set([item as Electron.DownloadItem]) })
  r.sizes.set(p.spaceId, { width: 12, height: 12 })
  r.taken.add(p.spaceId)
  await api.dropSpace(p.spaceId)
  expect(cancel).toHaveBeenCalledOnce()
  expect(r.sessions.has(p.jar)).toBe(false)
  expect(r.taken.has(p.spaceId)).toBe(false)
  expect(r.sizes.has(p.spaceId)).toBe(false)
  expect(r.answered('a', site, 'camera')).toBeUndefined()
  expect(r.answered('aa', site, 'camera')).toBe(true)
})

test('forgetting a site clears only its origin and normalizes cookie deletion URLs', async () => {
  const { api, runtime: r, p, wc } = setup('user')
  const remove = vi.fn()
  const clearStorageData = vi.fn()
  Object.assign(wc.session, {
    cookies: {
      get: async () => [{ domain: '.example.test', secure: true, path: '/a', name: 'a' }, { name: 'b' }],
      remove,
    },
    clearStorageData,
  })
  const login = r.loginOf(p.jar)
  login.storage = { [site]: [['a', '1']], other: [['b', '2']] }
  r.visited(p.jar).add(site)
  await api.act(p.id, { do: 'forgetSite' })
  expect(remove.mock.calls).toEqual([
    [site + '/a', 'a'],
    ['http://example.test/', 'b'],
  ])
  expect(clearStorageData).toHaveBeenCalledWith({ origin: site })
  expect(login.storage).toEqual({ other: [['b', '2']] })
  expect(r.visited(p.jar).has(site)).toBe(false)
  expect(wc.reload).toHaveBeenCalledOnce()
})

test('dropping a profile cancels its pending downloads, removes its login store and leaves other profiles intact', async () => {
  const { runtime: r, api } = setup()
  const work = jarOf('work')
  const other = jarOf('other')
  const cancel = vi.fn()
  const item: Partial<Electron.DownloadItem> = { cancel }
  const clear = vi.fn()
  const cookies: Partial<Electron.Cookies> = { set: async () => {} }
  const ses: Partial<Electron.Session> = {
    clearStorageData: clear,
    clearAuthCache: clear,
    clearCache: clear,
    cookies: cookies as Electron.Cookies,
  }
  r.sessions.set(work, { ses: ses as Electron.Session, items: new Set([item as Electron.DownloadItem]) })
  const cookie = { name: 'theme', domain: '.example.test', path: '/', value: 'dark' }
  expect(await api.addCookies([cookie, { ...cookie, expirationDate: 1 }], 'work')).toBe(1)
  for (const jar of [work, other]) {
    writeFileSync(r.loginFile(jar), 'fixture')
    r.visited(jar).add(site)
  }
  await api.dropProfile('work')
  expect(cancel).toHaveBeenCalledOnce()
  expect(clear).toHaveBeenCalledTimes(3)
  expect(r.logins.has(work)).toBe(false)
  expect(r.sessions.has(work)).toBe(false)
  expect(r.origins.has(work)).toBe(false)
  expect(existsSync(r.loginFile(work))).toBe(false)
  expect(existsSync(r.loginFile(other))).toBe(true)
  expect(r.visited(other)).toContain(site)
})

test('mobile emulation fits a narrow view and restores the full pane when disabled', async () => {
  const { api, p, wc, view } = setup('user')
  p.area = { x: 10, y: 20, width: 350, height: 284 }
  api.act(p.id, { do: 'view', id: 'mobile-s' })
  await setImmediate()
  expect(view.setBounds).toHaveBeenLastCalledWith({ x: 105, y: 20, width: 160, height: 284 })
  expect(wc.debugger.sendCommand).toHaveBeenCalledWith(
    'Emulation.setDeviceMetricsOverride',
    { width: 320, height: 568, deviceScaleFactor: 2, mobile: true, scale: 0.5 },
    undefined,
  )
  api.display(p.id, { zoom: 125, scheme: 'dark', fit: true })
  api.display(p.id, { zoom: 125, scheme: 'dark', fit: true })
  await setImmediate()
  expect(wc.setZoomFactor).toHaveBeenLastCalledWith(1.25)
  expect(wc.executeJavaScriptInIsolatedWorld).toHaveBeenCalledOnce()
  api.act(p.id, { do: 'view', id: null })
  await setImmediate()
  expect(view.setBounds).toHaveBeenLastCalledWith(p.area)
  expect(wc.debugger.sendCommand).toHaveBeenLastCalledWith('Emulation.clearDeviceMetricsOverride', {}, undefined)
})

test('multiple security-key accounts require a visible page and pending choices expire', async () => {
  const { p, runtime: r } = setup('user')
  vi.mocked(webContents.fromFrame).mockReturnValue(p.view.webContents)
  const request: Electron.SelectWebauthnAccountDetails = {
    frame: { origin: site } as Electron.WebFrameMain,
    relyingPartyId: 'example.test',
    accounts: [
      { credentialId: 'one', name: ' reader ', displayName: ' Reader ' },
      { credentialId: 'two', name: '', displayName: '' },
    ],
  }
  const pending = r.askAccount(request)
  expect(p.ask?.view).toMatchObject({
    kind: 'account',
    from: site,
    accounts: [{ name: 'Reader', detail: 'reader' }, { name: '#2' }],
  })
  vi.advanceTimersByTime(60_000)
  expect(await pending).toBeNull()
  expect(p.ask).toBeUndefined()
  const next = r.askAccount(request)
  r.settle(p, { ok: true, text: '1' })
  expect(await next).toBe('two')
  p.placed = false
  expect(await r.askAccount(request)).toBeNull()
})

test('keyboard zoom belongs to the placed page and stops after detaching it', () => {
  const { p, wc, runtime: r, events, win } = setup('user')
  r.watch(p)
  const preventDefault = vi.fn()
  const mac = process.platform === 'darwin'
  const key = (code: string) =>
    wc.emit(
      'before-input-event',
      { preventDefault },
      { code, key: '=', type: 'keyDown', meta: mac, control: !mac, shift: false, alt: false },
    )
  key('Equal')
  key('Minus')
  key('Digit0')
  expect(events.zoomBy.mock.calls).toEqual([
    [p.id, 'in'],
    [p.id, 'out'],
    [p.id, 'reset'],
  ])
  key('KeyF')
  expect(win.webContents.focus).toHaveBeenCalledOnce()
  r.detach(p)
  key('Equal')
  expect(events.zoomBy).toHaveBeenCalledTimes(3)
  expect(preventDefault).toHaveBeenCalledTimes(4)
})

test('a paused profile switch keeps only the last address and closes a waiting tab without loading it', () => {
  const { api, p, wc, runtime: r } = setup('user')
  const waiting = new Map<string, Opening>()
  r.held.set(p.jar, waiting)
  const opening = { pageId: p.id, owner: p.owner, spaceId: p.spaceId, url: site }
  api.open(opening)
  api.navigate(p.id, site + '/later')
  expect(waiting.get(p.id)).toEqual({ ...opening, url: site + '/later' })
  expect(wc.loadURL).not.toHaveBeenCalled()
  r.pages.delete(p.id)
  api.close(p.id)
  expect(waiting.size).toBe(0)
})

test('page actions stop at a destroyed view and find-end preserves selection', () => {
  const { api, p, wc, events } = setup('user')
  api.act(p.id, { do: 'findEnd' })
  expect(wc.stopFindInPage).toHaveBeenCalledWith('keepSelection')
  api.act(p.id, { do: 'mute', on: true })
  expect(events.state).toHaveBeenCalledWith(p.id, { muted: true })
  expect(wc.setAudioMuted).toHaveBeenCalledWith(true)
  api.back(p.id)
  api.act(p.id, { do: 'forward' })
  expect(wc.navigationHistory.goBack).toHaveBeenCalledOnce()
  expect(wc.navigationHistory.goForward).toHaveBeenCalledOnce()
  Object.assign(wc, { isDestroyed: () => true })
  api.act(p.id, { do: 'mute', on: false })
  api.back(p.id)
  expect(wc.setAudioMuted).toHaveBeenCalledOnce()
  expect(wc.navigationHistory.goBack).toHaveBeenCalledOnce()
})

test('a download or something unfinished in a page counts as busy', () => {
  const { api, p, runtime } = setup()
  expect(api.busy()).toBe(false)
  p.dirty = true
  expect(api.busy()).toBe(true)
  delete p.dirty
  const download = (state: string) => ({ view: { state } }) as unknown as Parameters<typeof runtime.downloads.set>[1]
  runtime.downloads.set('d', download('done'))
  expect(api.busy()).toBe(false)
  runtime.downloads.set('d', download('active'))
  expect(api.busy()).toBe(true)
})
