// @vitest-environment jsdom
import { EventEmitter } from 'node:events'
import { setImmediate } from 'node:timers/promises'
import { afterEach, expect, test, vi } from 'vitest'
import { dialog } from 'electron'
import { watchPasskeys } from '../src/passkeys/watch.js'
import { guardLeave } from '../src/leave.js'
import { extensionItems, pageMenu } from '../src/browser-menu.js'
import { insertDictation } from '../src/browser-dictation.js'
import { entriesOf, writeCookies, readCookies } from '../src/browser-login.js'

vi.mock('electron', () => ({ dialog: { showMessageBox: vi.fn() } }))
afterEach(() => {
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

test('passkey requests report a single busy interval and cancellation leaves conditional requests alone', async () => {
  class Container {
    async get({ signal }: { publicKey?: object; signal?: AbortSignal; mediation?: string }) {
      if (!signal) return null
      return new Promise<null>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
    }
    create = this.get
  }
  const capabilities = {
    isConditionalMediationAvailable: async () => true,
    getClientCapabilities: async () => ({ userVerifyingPlatformAuthenticator: true, hybridTransport: true }),
  }
  vi.stubGlobal('PublicKeyCredential', capabilities)
  vi.stubGlobal('CredentialsContainer', Container)
  const report = vi.fn()
  const cancel = watchPasskeys(report)
  expect(await capabilities.isConditionalMediationAvailable()).toBe(false)
  expect(await capabilities.getClientCapabilities()).toMatchObject({
    hybridTransport: false,
    conditionalGet: false,
    passkeyPlatformAuthenticator: true,
  })
  const container = new Container()
  expect(await container.get({ publicKey: {}, mediation: 'conditional' })).toBeNull()
  expect(report).not.toHaveBeenCalled()
  const external = new AbortController()
  const first = container.get({ publicKey: {}, signal: external.signal })
  const second = container.get({ publicKey: {} })
  external.abort()
  await expect(first).rejects.toMatchObject({ name: 'AbortError' })
  expect(report.mock.calls).toEqual([[true]])
  cancel()
  await expect(second).rejects.toMatchObject({ name: 'NotAllowedError' })
  expect(report.mock.calls).toEqual([[true], [false]])
})

test('the last pending leave action wins and discard is consumed exactly once', async () => {
  const wc = Object.assign(new EventEmitter(), { loadURL: vi.fn(async () => {}), reload: vi.fn() })
  const win = { webContents: wc, isDestroyed: () => false, close: vi.fn() }
  const opts = { ko: () => false, quitting: vi.fn(() => false), show: vi.fn(), stay: vi.fn(), quit: vi.fn() }
  const guard = guardLeave(Object.assign(win, {} as Electron.BrowserWindow), opts)
  const block = vi.fn()
  const leave = () => wc.emit('will-prevent-unload', { preventDefault: block })
  vi.mocked(dialog.showMessageBox)
    .mockResolvedValueOnce({ response: 0, checkboxChecked: false })
    .mockResolvedValueOnce({ response: 1, checkboxChecked: false })
  guard.load('https://example.test/')
  leave()
  expect(guard.deferClose()).toBe(true)
  await setImmediate()
  expect(opts.show).toHaveBeenCalledOnce()
  expect(win.close).toHaveBeenCalledOnce()
  expect(wc.loadURL).toHaveBeenCalledOnce()
  leave()
  expect(block).toHaveBeenCalledOnce()
  opts.quitting.mockReturnValue(true)
  leave()
  await setImmediate()
  expect(opts.quit).not.toHaveBeenCalled()
  expect(opts.stay).toHaveBeenCalledTimes(3)
})

test('page menus preserve raw selection when escaping search labels and omit external actions for non-web links', () => {
  const act = {
    back: vi.fn(),
    forward: vi.fn(),
    reload: vi.fn(),
    replace: vi.fn(),
    learn: vi.fn(),
    openTab: vi.fn(),
    external: vi.fn(),
    copy: vi.fn(),
    copyImage: vi.fn(),
    saveImage: vi.fn(),
    search: vi.fn(),
    print: vi.fn(),
    inspect: vi.fn(),
  }
  const selection = '  A & B\n  ' + 'word '.repeat(10)
  const opts = { ko: false, canGoBack: true, canGoForward: false, search: 'kagi' } as const
  const page = {
    isEditable: false,
    linkURL: 'mailto:demo@example.test',
    srcURL: '',
    mediaType: 'none',
    hasImageContents: false,
    selectionText: selection,
    misspelledWord: '',
    dictionarySuggestions: [],
    editFlags: {} as Electron.ContextMenuParams['editFlags'],
    pageURL: 'https://example.test/',
  } as const
  const menu = pageMenu({ ...page, dictionarySuggestions: [] }, opts, act)
  expect(menu.map((i) => i.label)).not.toContain('Open Link in New Tab')
  const search = menu.find((i) => i.label?.startsWith('Search Kagi'))!
  expect(search.label).toMatch(/^Search Kagi for “A && B .*…”$/)
  Reflect.apply(search.click!, null, [])
  expect(act.search).toHaveBeenCalledWith(selection.trim())
  const blank = pageMenu({ ...page, dictionarySuggestions: [], selectionText: '', linkURL: '' }, opts, act)
  expect(blank.find((i) => i.label === 'Forward')?.enabled).toBe(false)
  expect(blank.find((i) => i.label === 'Back')?.enabled).toBe(true)
})

test('nested extension menu clicks keep their source extension and token', () => {
  const click = vi.fn()
  const child = { key: 'leaf', title: 'B&W', type: 'checkbox', checked: true, enabled: true, children: [] } as const
  const items = extensionItems(
    {
      token: 'turn',
      groups: [
        {
          extensionId: 'reader',
          items: [{ ...child, key: 'parent', title: 'Colors', children: [{ ...child, children: [] }] }],
        },
      ],
    },
    click,
  )
  const submenu = items[1]!.submenu
  if (!Array.isArray(submenu)) throw new Error('missing submenu')
  expect(submenu[0]).toMatchObject({ label: 'B&&W', checked: true })
  Reflect.apply(submenu[0]!.click!, null, [])
  expect(click).toHaveBeenCalledWith({ token: 'turn', extensionId: 'reader', key: 'leaf' })
})

test('dictation follows shadow focus, respects selection and skips passwords', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const input = document.createElement('input')
  host.attachShadow({ mode: 'open' }).append(input)
  input.value = 'one old three'
  input.focus()
  input.setSelectionRange(4, 7)
  document.execCommand = vi.fn((_command, _ui, value) => {
    input.setRangeText(value!)
    return true
  })
  const frame = { frames: [], executeJavaScript: async (code: string) => window.eval(code) }
  expect(await insertDictation(frame, 'two')).toBe(true)
  expect(input.value).toBe('one two three')
  input.type = 'password'
  expect(await insertDictation(frame, 'hidden')).toBe(false)
  expect(document.execCommand).toHaveBeenCalledOnce()
})

test('cookie import preserves existing values, rejects expired entries and restricts site suffixes', async () => {
  const cookies = {
    get: async () => [
      { name: 'one', domain: '.example.test', value: 'old', path: '/' },
      { name: 'two', domain: 'notexample.test', value: 'unrelated' },
    ],
    set: vi.fn(async () => {}),
  }
  const ses = Object.assign({ cookies }, {} as Electron.Session)
  expect(await readCookies(ses, 'example.test')).toMatchObject([{ name: 'one' }])
  const base = { name: 'one', domain: '.example.test', value: 'new', path: '/', secure: true, sameSite: 'lax' } as const
  expect(
    await writeCookies(
      ses,
      [base, { ...base, name: 'old', expirationDate: 1 }, { ...base, name: 'valid', hostOnly: true }],
      true,
    ),
  ).toBe(1)
  expect(cookies.set).toHaveBeenCalledExactlyOnceWith({
    name: 'valid',
    url: 'https://example.test/',
    value: 'new',
    path: '/',
    secure: true,
    sameSite: 'lax',
  })
  expect(entriesOf([['name', 'value'], ['bad', 1], null])).toEqual([['name', 'value']])
  expect(entriesOf([['x', 'a'.repeat(1000000)]])).toEqual([])
})
