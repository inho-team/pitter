import { PASSKEY_PENDING, PASSKEY_CANCEL } from '../src/passkeys/channels.js'
import { EventEmitter } from 'node:events'
import { setImmediate } from 'node:timers/promises'
import { expect, test, vi } from 'vitest'
import { setup, site } from './host-fixture.js'
import { app, session, WebContentsView, net, dialog } from 'electron'
import { DOC_SCHEME } from '@pitter/protocol'
import { BROWSER_PROMPT } from '../src/commands.js'

test.each(['navigate', 'replace'])('waits for browser settings before loading a tab (%s)', async (action) => {
  const { api, runtime, p, wc } = setup('user')
  const pending = Promise.withResolvers<object>()
  wc.debugger.sendCommand.mockReturnValueOnce(pending.promise)
  p.emulation.view = 'mobile-m'
  api.navigate(p.id, site + '/first')
  await setImmediate()
  expect(wc.loadURL).not.toHaveBeenCalled()
  expect(wc.debugger.sendCommand).toHaveBeenCalledWith(
    'Emulation.setUserAgentOverride',
    expect.objectContaining({ userAgent: expect.stringContaining('iPhone') }),
    undefined,
  )
  if (action === 'replace') runtime.pages.set(p.id, { ...p })
  else api.navigate(p.id, site + '/last')
  await setImmediate()
  expect(wc.loadURL).not.toHaveBeenCalled()
  pending.resolve({})
  await setImmediate()
  if (action === 'replace') expect(wc.loadURL).not.toHaveBeenCalled()
  else expect(wc.loadURL).toHaveBeenCalledExactlyOnceWith(site + '/last')
})

test('page prompts share matching auth challenges and cancel on document replacement', () => {
  const { wc, p, runtime: r, events } = setup('user')
  r.takeDialogs(p)
  const e = { preventDefault: vi.fn() }
  const done = vi.fn()
  const auth = () =>
    app.emit('login', e, wc, { url: site, firstAuthAttempt: true }, { scheme: 'basic', realm: 'work' }, done)
  auth()
  auth()
  expect(events.state).toHaveBeenCalledOnce()
  expect(p.ask?.answer).toHaveLength(2)
  wc.emit('-cancel-dialogs')
  expect(done).not.toHaveBeenCalled()
  r.settle(p, { ok: false })
  expect(done).toHaveBeenCalledTimes(2)
  const prompt = { senderFrame: { origin: site }, returnValue: undefined }
  wc.ipc.emit(BROWSER_PROMPT, prompt, 'name', 'guest')
  expect(p.ask?.view).toMatchObject({ kind: 'prompt', from: site, text: 'name', value: 'guest' })
  r.settle(p, { ok: true, text: 'reader' })
  expect(prompt.returnValue).toBe('reader')
  const answer = vi.fn()
  wc.emit(
    '-run-dialog',
    { dialogType: 'confirm', messageText: 'continue?', frame: { origin: 'https://frame.test' } },
    answer,
  )
  expect(p.ask?.view).toMatchObject({ kind: 'confirm', from: 'https://frame.test' })
  wc.emit('-cancel-dialogs')
  expect(answer).toHaveBeenCalledWith(false, '')
})

test('popups are limited to one per press and zoom wheel events are rate limited', () => {
  const { p, wc, runtime: r, events } = setup('user')
  r.watch(p)
  const open = wc.setWindowOpenHandler.mock.calls[0]![0]
  const request = { url: site, disposition: 'background-tab' }
  expect(open(request)).toEqual({ action: 'deny' })
  wc.emit('before-mouse-event', {}, { type: 'mouseDown' })
  expect(open(request).action).toBe('allow')
  expect(open(request)).toEqual({ action: 'deny' })
  expect(events.popup).toHaveBeenCalledExactlyOnceWith(p.id, site, true)
  const e = { preventDefault: vi.fn() }
  const zoom = () => wc.emit('before-mouse-event', e, { type: 'mouseWheel', modifiers: ['control'], deltaY: -3 })
  zoom()
  zoom()
  expect(e.preventDefault).toHaveBeenCalledTimes(2)
  expect(events.zoomBy).toHaveBeenCalledExactlyOnceWith(p.id, 'in')
})

test('failed main navigation survives stop-loading and stale views cannot overwrite replacement state', () => {
  const { p, wc, runtime: r, events } = setup()
  r.watch(p)
  wc.emit('did-start-loading')
  wc.emit('did-fail-load', {}, -3, 'abort', site, true)
  wc.emit('did-fail-load', {}, -1, 'subframe', site, false)
  expect(events.state).toHaveBeenCalledOnce()
  p.unrouted = 'refused'
  wc.emit('did-fail-load', {}, -1, 'failed', site, true)
  wc.emit('did-stop-loading')
  vi.advanceTimersByTime(31)
  expect(events.state.mock.calls.slice(1)).toEqual([
    [p.id, expect.objectContaining({ url: site, error: { code: -102, text: 'ERR_CONNECTION_REFUSED' } })],
    [p.id, { loading: false }],
  ])
  p.post = true
  wc.emit('did-start-navigation', { isMainFrame: true })
  wc.emit('did-navigate', {}, site)
  expect(p.dirty).toBe(true)
  expect(r.visited(p.jar)).toContain(site)
  expect(events.state).toHaveBeenLastCalledWith(p.id, expect.objectContaining({ title: 'Example', canGoBack: true }))
  events.state.mockClear()
  const replacement = { ...p }
  r.pages.set(p.id, replacement)
  wc.emit('page-title-updated', {}, 'stale')
  wc.emit('destroyed')
  expect(events.state).not.toHaveBeenCalled()
  expect(r.pages.get(p.id)).toBe(replacement)
})

test('fullscreen resize listeners release on exit and restore the previous area', () => {
  const { p, wc, win, view, runtime: r } = setup('user')
  p.area = { x: 2, y: 3, width: 40, height: 50 }
  r.watch(p)
  wc.emit('enter-html-full-screen')
  expect(view.setBounds).toHaveBeenCalledWith({ x: 0, y: 0, width: 800, height: 600 })
  expect(win.listenerCount('resize')).toBe(1)
  wc.emit('leave-html-full-screen')
  expect(win.listenerCount('resize')).toBe(0)
  expect(view.setBounds).toHaveBeenLastCalledWith(p.area)
})

test('picker spots are ratios of the page area and queue only the first press before registration', () => {
  const { api, p, wc, win } = setup('user')
  const hold = api.holdMouse(p.id, true)
  const press = vi.fn()
  const e = { preventDefault: vi.fn() }
  const click = (x: number) =>
    wc.emit('before-mouse-event', e, { type: 'mouseDown', button: 'left', globalX: x, globalY: 250, clickCount: 1 })
  win.webContents.emit('before-input-event', {}, { type: 'keyDown', key: 'Shift', shift: true })
  click(150)
  click(175)
  hold.onPress(press)
  expect(press).toHaveBeenCalledExactlyOnceWith({ x: 0.15, y: 0.4, shift: true })
  click(150)
  // No press reaches the page, including one after the picker is ready.
  expect(e.preventDefault).toHaveBeenCalledTimes(3)
  wc.emit('before-mouse-event', e, { type: 'mouseMove', globalX: 180, globalY: 250 })
  wc.emit('before-input-event', e, { code: 'KeyS', type: 'keyDown' })
  expect(press).toHaveBeenLastCalledWith({ x: 0.3, y: 0.4, key: 's' })
  hold.done()
  wc.emit('before-mouse-event', e, { type: 'mouseUp' })
  expect(wc.listenerCount('before-mouse-event')).toBe(0)
  expect(win.webContents.listenerCount('before-input-event')).toBe(0)
})

test('find ignores unrelated replies and removes its handler on the last result or timeout', async () => {
  const { api, p, wc } = setup('user')
  const find = () => api.act(p.id, { do: 'find', text: 'book', next: true, back: true })
  const result = find()
  expect(wc.findInPage).toHaveBeenCalledWith('book', { forward: false, findNext: false })
  const emit = (requestId: number, matches: number, finalUpdate: boolean) =>
    wc.emit('found-in-page', {}, { requestId, matches, finalUpdate, activeMatchOrdinal: 1 })
  emit(8, 2, true)
  emit(42, 3, false)
  emit(42, 5, true)
  expect(await result).toEqual({ active: 1, total: 5 })
  expect(wc.listenerCount('found-in-page')).toBe(0)
  const next = find()
  emit(42, 4, false)
  vi.advanceTimersByTime(3000)
  expect(await next).toEqual({ active: 1, total: 4 })
  expect(wc.listenerCount('found-in-page')).toBe(0)
})

test('capture pads the selection, scales to the view and clips at all edges', async () => {
  const { api, p, wc } = setup('user')
  const rect = { x: 1, y: 2, width: 160, height: 80 }
  expect(await api.shot(p.id, rect)).toBe(Buffer.from('picture').toString('base64'))
  expect(wc.capturePage.mock.calls).toEqual([
    [{ x: 0, y: 0, width: 1, height: 1 }],
    [{ x: 0, y: 0, width: 200, height: 100 }],
  ])
  expect(await api.shot(p.id, { ...rect, x: 300 })).toBe('')
})

function partition() {
  const ses = Object.assign(new EventEmitter(), {
    setUserAgent: vi.fn(),
    setProxy: vi.fn(),
    cookies: new EventEmitter(),
    protocol: { handle: vi.fn() },
    webRequest: {
      onBeforeRequest: vi.fn(),
      onBeforeSendHeaders: vi.fn(),
      onCompleted: vi.fn(),
      onErrorOccurred: vi.fn(),
      onBeforeRedirect: vi.fn(),
    },
    setPermissionRequestHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
    setDevicePermissionHandler: vi.fn(),
    registerPreloadScript: vi.fn(),
  })
  vi.mocked(session.fromPartition).mockReturnValue(Object.assign(ses, {} as Electron.Session))
  return ses
}

test('preview sessions allow document resources only and ask before following a clicked web link', async () => {
  const { runtime: r, p, wc, events } = setup('user')
  const ses = partition()
  vi.mocked(WebContentsView).mockImplementation(function () {
    return p.view
  })
  const doc = r.add({ id: 'preview', owner: 'user', jar: 'docs', spaceId: 'docs' })
  doc.placed = true
  const check = ses.webRequest.onBeforeRequest.mock.calls[0]![0]
  const done = vi.fn()
  check({ url: site }, done)
  expect(done).toHaveBeenLastCalledWith({ cancel: true })
  check({ url: DOC_SCHEME + '://doc/res' }, done)
  expect(done).toHaveBeenLastCalledWith({ cancel: false })
  expect(wc.setWebRTCIPHandlingPolicy).toHaveBeenCalledWith('disable_non_proxied_udp')
  const e = { preventDefault: vi.fn() }
  wc.emit('will-navigate', e, site)
  expect(doc.ask).toBeUndefined()
  wc.emit('before-mouse-event', {}, { type: 'mouseDown' })
  wc.emit('will-navigate', e, site)
  expect(e.preventDefault).toHaveBeenCalledTimes(2)
  expect(doc.ask?.view).toMatchObject({ kind: 'link', url: site })
  r.settle(doc, { ok: true })
  await setImmediate()
  expect(events.openFrom).toHaveBeenCalledWith('preview', { url: site }, false)
})

test('session callbacks track submitted forms and share per-site media decisions', async () => {
  const { runtime: r, p, wc, events } = setup()
  const ses = partition()
  r.sessionOf(p.jar, p.owner)
  const done = vi.fn()
  const check = ses.webRequest.onBeforeRequest.mock.calls[0]![0]
  check({ url: site + '/', resourceType: 'mainFrame', method: 'POST', webContents: wc }, done)
  expect(p.post).toBe(true)
  expect(done).toHaveBeenCalledWith({ cancel: false })
  events.permission.mockResolvedValue(true)
  const request = ses.setPermissionRequestHandler.mock.calls[0]![0]
  request(wc, 'media', done, { requestingUrl: site + '/camera', mediaTypes: ['video', 'audio'] })
  await setImmediate()
  expect(events.permission).toHaveBeenCalledWith(p.id, 'example.test', ['camera', 'microphone'])
  expect(done).toHaveBeenLastCalledWith(true)
  const allowed = ses.setPermissionCheckHandler.mock.calls[0]![0]
  expect(allowed(wc, 'fullscreen', site, {})).toBe(false)
  r.taken.add(p.spaceId)
  expect(allowed(wc, 'fullscreen', site, {})).toBe(true)
})

test('download updates coalesce and cancellation releases the reserved name', () => {
  const { runtime: r, events, p, dir } = setup('user')
  const ses = partition()
  vi.mocked(app.getPath).mockReturnValue(dir)
  r.sessionOf(p.jar, p.owner)
  const start = () => {
    const item = Object.assign(new EventEmitter(), {
      setSavePath: vi.fn(),
      getFilename: () => 'book.txt',
      getReceivedBytes: () => 4,
      getTotalBytes: () => 10,
    })
    ses.emit('will-download', {}, item)
    return item
  }
  const first = start()
  const second = start()
  expect(first.setSavePath.mock.calls).not.toEqual(second.setSavePath.mock.calls)
  first.emit('updated')
  first.emit('updated')
  expect(events.downloads).toHaveBeenCalledTimes(2)
  vi.advanceTimersByTime(300)
  expect(events.downloads).toHaveBeenCalledTimes(3)
  first.emit('done', {}, 'cancelled')
  expect(r.downloads.get('d1')?.view.state).toBe('cancelled')
  expect(start().setSavePath.mock.calls).toEqual(first.setSavePath.mock.calls)
})

test('history icons omit credentials, share in-flight work and retry after invalid content', async () => {
  const { api } = setup('user')
  const ses = partition()
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response('not an icon', { headers: { 'content-type': 'text/html' } }))
    .mockImplementation(
      async () => new Response(new Uint8Array([1, 2]), { headers: { 'content-type': 'image/png; charset=binary' } }),
    )
  Object.assign(ses, { fetch })
  const url = site + '/icon'
  expect(await api.icon(url)).toBeUndefined()
  const retry = api.icon(url)
  expect(api.icon(url)).toBe(retry)
  expect(await retry).toEqual({ type: 'image/png', data: new Uint8Array([1, 2]) })
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(fetch).toHaveBeenLastCalledWith(url, expect.objectContaining({ credentials: 'omit' }))
  await api.icon(url, { profile: 'work' })
  expect(fetch).toHaveBeenCalledTimes(3)
  expect(fetch.mock.calls[2]![1]).not.toHaveProperty('credentials')
})

test('switching a profile to a new session restores cookies before clearing the old session', async () => {
  const { runtime: r } = setup()
  const old = partition()
  const cookie = { domain: '.example.test', name: 'theme', value: 'dark', path: '/', secure: true }
  Object.assign(old.cookies, { get: async () => [cookie] })
  const clear = vi.fn(async () => {})
  Object.assign(old, { clearStorageData: clear, clearAuthCache: clear, clearCache: clear })
  const set = vi.fn(async () => {})
  const moving = r.move('work', async () => {
    const next = partition()
    Object.assign(next.cookies, { set })
  })
  await expect(r.move('work', async () => {})).rejects.toThrow('previous')
  await moving
  expect(set).toHaveBeenCalledWith(expect.objectContaining({ ...cookie, url: 'https://example.test/' }))
  expect(clear).toHaveBeenCalledTimes(3)
  expect(set.mock.invocationCallOrder[0]).toBeLessThan(clear.mock.invocationCallOrder[0]!)
  expect(r.held.has('me-work')).toBe(false)
})

test('a remote inspector tracks genuine presses and typing separately and releases after event delivery', async () => {
  const { api, p, wc, runtime: r } = setup('user')
  p.quiet = true
  r.lent.set(p.id, false)
  const inspection = await api.inspect(p.id)
  await inspection.cdp.send('Input.dispatchTouchEvent', { type: 'touchMove' })
  expect(p.quiet).toBe(true)
  await inspection.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd' })
  expect(p.quiet).toBeUndefined()
  expect(p.dirty).toBeUndefined()
  await inspection.cdp.send('Input.insertText', { text: 'book' })
  expect(p.dirty).toBe(true)
  inspection.done()
  expect(r.inspecting.has(p.id)).toBe(true)
  await setImmediate()
  expect(r.inspecting.has(p.id)).toBe(false)
  expect(r.releasing.has(p.id)).toBe(false)
  expect(wc.debugger.sendCommand).toHaveBeenCalledWith('Emulation.clearDeviceMetricsOverride', {}, undefined)
})

test('a page replacement ignores late destruction and cancels pending passkey prompts on navigation', () => {
  const { runtime: r, p, wc } = setup()
  partition()
  vi.mocked(WebContentsView).mockImplementation(function () {
    return p.view
  })
  const page = r.add({ owner: 'agent', id: p.id, spaceId: p.spaceId, jar: p.jar })
  expect(r.forget(p)).toBe(false)
  const senderFrame = { frameTreeNodeId: 4, isDestroyed: () => false, origin: site, send: vi.fn() }
  wc.ipc.emit(PASSKEY_PENDING, { senderFrame }, true)
  expect(page.passkeys?.waiting?.from).toBe(site)
  page.passkeys?.cancel()
  expect(senderFrame.send).toHaveBeenCalledWith(PASSKEY_CANCEL)
  wc.emit('did-frame-navigate', {}, site, 200, 'OK', true)
  vi.advanceTimersByTime(110)
  expect(page.passkeys?.waiting).toBeUndefined()
  wc.emit('render-process-gone', {}, { reason: 'crashed' })
  expect(wc.close).toHaveBeenCalledOnce()
  expect(r.pages.has(p.id)).toBe(false)
})

test('docked tools survive a renderer crash and wait for the old view to detach before reopening', async () => {
  const { api, p, wc, win, events, runtime: r } = setup('user')
  const openDevTools = vi.fn()
  Object.assign(wc, { setDevToolsWebContents: vi.fn(), openDevTools })
  const tools = () => ({
    webContents: Object.assign(new EventEmitter(), { isDestroyed: () => false, close: vi.fn() }),
    getBounds: () => ({ x: 3, y: 3, width: 90, height: 60 }),
    setBounds: vi.fn(),
  })
  const first = tools()
  const second = tools()
  const make = vi.mocked(WebContentsView)
  make.mockImplementationOnce(function () {
    return Object.assign(first, {} as Electron.WebContentsView)
  })
  make.mockImplementationOnce(function () {
    return Object.assign(second, {} as Electron.WebContentsView)
  })
  await api.act(p.id, { do: 'devtools', to: 'dock' })
  api.place('devtools:' + p.id, { x: 2, y: 2, width: 60, height: 40 })
  expect(first.setBounds).toHaveBeenCalledWith(first.getBounds())
  expect(events.state).toHaveBeenCalledWith(p.id, { devtools: true })
  wc.emit('render-process-gone')
  wc.emit('dom-ready')
  expect(first.webContents.close).toHaveBeenCalledOnce()
  wc.emit('devtools-closed')
  expect(second.setBounds).toHaveBeenCalledWith(first.getBounds())
  expect(win.contentView.addChildView).toHaveBeenLastCalledWith(second)
  const detach = api.act(p.id, { do: 'devtools', to: 'window' })
  expect(second.webContents.close).toHaveBeenCalledOnce()
  expect(openDevTools).toHaveBeenCalledTimes(2)
  wc.emit('devtools-closed')
  await detach
  expect(openDevTools).toHaveBeenLastCalledWith({ mode: 'detach' })
  expect(r.docks.isOpen(p.id, p.view.webContents)).toBe(true)
  wc.emit('devtools-closed')
  expect(r.docks.isOpen(p.id, p.view.webContents)).toBe(false)
  expect(wc.listenerCount('dom-ready')).toBe(0)
})

test('a routed session installs the loopback proxy before requests and handles failure headers only on main frames', async () => {
  const { runtime: r, events, p, wc } = setup('user')
  const ses = partition()
  const closed = vi.fn(async () => {})
  const headers = vi.fn()
  Object.assign(ses, { closeAllConnections: closed })
  Object.assign(ses.webRequest, { onHeadersReceived: headers })
  const request = Object.assign(new EventEmitter(), { end: vi.fn() })
  vi.mocked(net.request).mockReturnValue(Object.assign(request, {} as Electron.ClientRequest))
  const proxy = { port: 3210, user: 'test', password: 'fixture', failed: () => 'unreachable' }
  events.route.mockResolvedValue(proxy)
  const pending = r.takeRoute(Object.assign(ses, {} as Electron.Session), 'tablet')
  await setImmediate()
  expect(ses.setProxy).toHaveBeenCalledWith(expect.objectContaining({ proxyRules: 'http://127.0.0.1:3210' }))
  expect(closed).toHaveBeenCalledBefore(request.end)
  request.emit('response', Object.assign(new EventEmitter(), { statusCode: 204 }))
  await pending
  const callback = headers.mock.calls[0]![0]
  const done = vi.fn()
  const failure = { webContents: wc, responseHeaders: { 'X-Pitter-Route': ['blocked'] } }
  callback({ ...failure, resourceType: 'image' }, done)
  expect(p.unrouted).toBeUndefined()
  callback({ ...failure, resourceType: 'mainFrame' }, done)
  expect(done).toHaveBeenLastCalledWith({ cancel: true })
  expect(r.unrouted(p, -1)).toBe('blocked')
  callback({ responseHeaders: {} }, done)
  expect(done).toHaveBeenLastCalledWith({ cancel: false })
})

test('window messages default to staying and text prompts never imply acceptance', async () => {
  const { api, p } = setup('user')
  vi.mocked(dialog.showMessageBox).mockResolvedValue({ response: 0, checkboxChecked: false })
  expect(await api.message(p.id, { type: 'beforeunload', message: 'leave?' })).toBe(true)
  expect(dialog.showMessageBox).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ buttons: ['Leave', 'Stay'], cancelId: 1, detail: 'example.test' }),
  )
  expect(await api.message(p.id, { type: 'prompt', message: 'input' })).toBe(false)
})

test('a user tab records its own console source and suppresses events after close', async () => {
  const { p, wc, api, runtime: r, events } = setup('user')
  r.watch(p)
  const message = { message: 'warning', level: 'warning', sourceId: site + '/file.js?token=private', lineNumber: 8 }
  wc.emit('console-message', message)
  expect(events.console).toHaveBeenCalledWith(p.id, { level: 'warn', from: 'file.js:8', text: 'warning' })
  wc.emit('audio-state-changed', { audible: false })
  expect(p.quietAt).toBeDefined()
  wc.emit('page-favicon-updated', {}, ['first', 'second'])
  expect(events.state).toHaveBeenLastCalledWith(p.id, { icon: 'first' })
  api.close(p.id)
  await setImmediate()
  expect(wc.close).toHaveBeenCalledOnce()
  wc.emit('console-message', message)
  expect(events.console).toHaveBeenCalledOnce()
})

test('network capture is opt-in, scoped to the live tab, and forgets pending requests on stop', () => {
  const { api, runtime, p, wc } = setup('user')
  const { webRequest } = partition()
  runtime.sessionOf(p.jar, p.owner)
  const before = webRequest.onBeforeRequest.mock.calls[0]![0]
  const complete = webRequest.onCompleted.mock.calls[0]![0]
  const debug = (action: 'start' | 'read' | 'stop') => api.debugNetwork!(p.id, action)
  const request = {
    id: 1,
    webContents: wc,
    method: 'POST',
    timestamp: 10,
    uploadData: ['private'],
    url: 'https://user:password@example.test/private?key=private#private',
  }
  const traceId = 'a'.repeat(32)
  const response = {
    ...request,
    timestamp: 42,
    statusCode: 201,
    responseHeaders: { 'Set-Cookie': ['private'], Traceparent: [`00-${traceId}-bbbbbbbbbbbbbbbb-01`] },
  }
  before(request, vi.fn())
  expect(debug('start')).toEqual({ active: true, network: [] })
  complete(response)
  before({ ...request, webContents: {} }, vi.fn())
  complete(response)
  expect(debug('read').network).toEqual([])
  before(request, vi.fn())
  complete(response)
  before(request, vi.fn())
  expect(debug('stop')).toEqual({
    active: false,
    network: [{ origin: site, method: 'POST', durationMs: 32, status: 201, traceId }],
  })
  debug('start')
  complete(response)
  expect(debug('read').network).toEqual([])
  runtime.forget(p)
  runtime.pages.set(p.id, p)
  expect(debug('read').active).toBe(false)
})

test('network history caps pending and completed requests and discards unsafe values', () => {
  const { api, runtime, p, wc } = setup('user')
  const { webRequest } = partition()
  runtime.sessionOf(p.jar, p.owner)
  const before = webRequest.onBeforeRequest.mock.calls[0]![0]
  const redirect = webRequest.onBeforeRedirect.mock.calls[0]![0]
  const fail = webRequest.onErrorOccurred.mock.calls[0]![0]
  const d = { webContents: wc, method: 'SECRET', timestamp: 1, url: site }
  api.debugNetwork!(p.id, 'start')
  for (let id = 0; id <= 200; id++) before({ ...d, id }, vi.fn())
  fail({ ...d, id: 0 })
  expect(api.debugNetwork!(p.id, 'read').network).toEqual([])
  for (let id = 1; id <= 200; id++) fail({ ...d, id, error: 'private' })
  before({ ...d, id: 201 }, vi.fn())
  redirect({ ...d, id: 201, statusCode: 302, responseHeaders: { traceparent: ['invalid'] } })
  const rows = api.debugNetwork!(p.id, 'read').network!
  expect(rows).toHaveLength(200)
  expect(rows[0]).toEqual({ origin: site, method: 'OTHER', durationMs: 0, status: 0 })
  expect(rows.at(-1)).toEqual({ origin: site, method: 'OTHER', durationMs: 0, status: 302 })
  p.owner = 'agent'
  expect(() => api.debugNetwork!(p.id, 'start')).toThrow()
})
