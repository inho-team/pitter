import { EventEmitter } from 'node:events'
import { runInNewContext } from 'node:vm'
import { expect, test, vi, afterEach } from 'vitest'
import { WebContentsView } from 'electron'
import { copySite, writeStorage } from '../src/browser-login.js'

vi.mock('electron', () => ({ WebContentsView: vi.fn() }))
afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
})

function store(initial: Record<string, string>, reject = false) {
  const jar = {
    get: async () => [
      { domain: '.example.test', name: 'example', value: 'a', sameSite: 'lax' },
      { domain: 'badexample.test', name: 'other', value: 'b' },
    ],
    set: vi.fn(async () => {
      if (reject) throw Error('blocked')
    }),
  }
  const localStorage = Object.assign(
    Object.create({
      getItem: (k: string) => initial[k] ?? null,
      setItem: (k: string, v: string) => {
        initial[k] = v
      },
    }),
    initial,
  )
  return { session: Object.assign({ cookies: jar, localStorage }, {} as Electron.Session), jar }
}

// Run the actual page expressions in isolated, synthetic storage. No URL ever leaves this fixture.
function pages(stalled = false) {
  const close = vi.fn()
  const commands = vi.fn()
  const urls: string[] = []
  vi.mocked(WebContentsView).mockImplementation(function (options) {
    const ses = options!.webPreferences!.session! as ReturnType<typeof store>['session']
    const dbg = Object.assign(new EventEmitter(), {
      attach: vi.fn(),
      sendCommand: async (method: string, params: { expression: string }) => {
        commands(method, params)
        if (method === 'Runtime.evaluate')
          return { result: { value: runInNewContext(params.expression, { localStorage: ses.localStorage }) } }
        return {}
      },
    })
    const wc = {
      debugger: dbg,
      close,
      isDestroyed: () => false,
      loadURL: async (url: string) => {
        urls.push(url)
        if (stalled) return new Promise<void>(() => {})
        if (url !== 'about:blank') dbg.emit('message', {}, 'Fetch.requestPaused', { requestId: 'page' })
      },
    }
    return Object.assign({ webContents: wc }, {} as Electron.WebContentsView)
  })
  return { commands, close, urls }
}
test('copying one site transfers only matching cookies and storage on intercepted blank documents', async () => {
  const { urls, commands, close } = pages()
  const from = store({ saved: 'a"b' })
  const data = { saved: 'old' }
  const to = store(data)
  const origin = 'https://sub.example.test'
  expect(
    await copySite(from.session, to.session, 'example.test', [origin, 'https://badexample.test', 'invalid']),
  ).toEqual({ count: 2, storage: { [origin]: [['saved', 'a"b']] } })
  expect(data.saved).toBe('a"b')
  expect(to.jar.set).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ name: 'example', url: 'http://example.test/' }),
  )
  expect(urls).toEqual(['about:blank', origin + '/', 'about:blank', origin + '/'])
  expect(commands).toHaveBeenCalledWith('Network.setBypassServiceWorker', { bypass: true })
  expect(commands).toHaveBeenCalledWith(
    'Fetch.fulfillRequest',
    expect.objectContaining({ requestId: 'page', responseCode: 200, body: '' }),
  )
  expect(close).toHaveBeenCalledTimes(2)
  await writeStorage(
    to.session,
    {
      [origin]: [
        ['saved', 'replacement'],
        ['new', 'added'],
      ],
    },
    true,
  )
  expect(data).toEqual({ saved: 'a"b', new: 'added' })
})
test('a stalled document is closed and rejected cookies are reported as a failed transfer', async () => {
  vi.useFakeTimers()
  const { close } = pages(true)
  const origin = 'https://example.test'
  const result = copySite(store({}).session, store({}, true).session, 'example.test', [origin])
  const failed = expect(result).rejects.toThrow('Could not copy the login info')
  await vi.advanceTimersByTimeAsync(5001)
  await failed
  expect(close).toHaveBeenCalledOnce()
})
