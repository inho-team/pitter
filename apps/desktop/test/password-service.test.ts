import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { afterEach, expect, onTestFinished, test, vi } from 'vitest'
import type { PasswordList, PasswordOffer } from '@pitter/protocol'
import { clipboard, WebContentsView } from 'electron'
import { createPasswords } from '../src/passwords/index.js'
import { PASSWORD_FILL, PASSWORD_SAYS, PASSWORD_WATCH } from '../src/passwords/messages.js'

vi.mock('electron', () => ({
  WebContentsView: vi.fn(),
  clipboard: { writeText: vi.fn(), clear: vi.fn(), readText: vi.fn() },
}))
afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

const origin = 'https://example.test'
async function service() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const dir = mkdtempSync(join(tmpdir(), 'password-service-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const win = {
    webContents: { isFocused: () => false },
    isDestroyed: () => false,
    contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
  }
  const confirm = vi.fn(async () => true)
  const unfilled = vi.fn()
  const passwords = createPasswords({
    window: () => Object.assign(win, {} as Electron.BrowserWindow),
    ko: () => false,
    cipher: { seal: async (text) => Buffer.from(text), open: async (bytes) => bytes.toString() },
    file: (id) => join(dir, id),
    prefsFile: join(dir, 'prefs.json'),
    owner: { confirm, check: async () => 'none' },
    jarOf: (id) => (id === 'work' ? 'work' : undefined),
    offers: vi.fn(),
    unfilled,
  })
  const act = (a: object) => passwords.act({ profile: 'work', ...a })
  const list = async () => (await act({ do: 'list' })) as PasswordList
  expect((await list()).state).toBe('ready')
  const mainFrame = { origin, send: vi.fn() }
  const wc = Object.assign(new EventEmitter(), {
    mainFrame,
    ipc: new EventEmitter(),
    isDestroyed: () => false,
    focus: vi.fn(),
  })
  passwords.attach({
    id: 'tab',
    jar: 'work',
    away: false,
    wc: Object.assign(wc, {} as Electron.WebContents),
    placed: () => true,
    bounds: () => ({ x: 20, y: 40, width: 400, height: 400 }),
  })
  const emit = (m: object, senderFrame = mainFrame) => wc.ipc.emit(PASSWORD_SAYS, { senderFrame }, m)
  return { passwords, mainFrame, wc, emit, confirm, unfilled, act, list, win }
}

test('only a top-frame success offers a save, the offer omits secrets and an answer is single-use', async () => {
  const { passwords, emit, list, mainFrame, wc, act } = await service()
  const offers = async () => (await passwords.act({ do: 'offers' })) as PasswordOffer[]
  const typed = {
    form: 'one',
    user: 'name',
    pass: 'secret',
    action: null,
    kind: 'login',
    username: 'reader',
    password: 'sample',
    newPassword: null,
  }
  emit({ say: 'submitted', typed }, { ...mainFrame })
  emit({ say: 'gone', form: 'one' })
  expect(await offers()).toEqual([])
  emit({ say: 'submitted', typed })
  wc.emit('did-start-navigation', { isMainFrame: true, initiator: origin })
  wc.emit('did-navigate', {}, origin, 200)
  wc.emit('dom-ready')
  expect(mainFrame.send).toHaveBeenCalledWith(PASSWORD_WATCH, { forms: true })
  vi.advanceTimersByTime(2500)
  const [offer] = await offers()
  expect(offer).toEqual({ id: expect.any(String), pageId: 'tab', origin, username: 'reader', mode: 'save' })
  const answer = { do: 'answer', id: offer!.id, to: 'save', username: ' reader ' }
  expect(await passwords.act(answer)).toEqual({})
  expect(await passwords.act(answer)).toEqual({ failed: 'gone' })
  const [saved] = (await list()).logins
  expect(saved).not.toHaveProperty('password')
  expect(await act({ do: 'show', id: saved!.id })).toEqual({ password: 'sample', note: '' })
  emit({ say: 'submitted', typed: { ...typed, password: 'changed' } })
  emit({ say: 'gone', form: 'one' })
  expect(await offers()).toMatchObject([{ mode: 'update' }])
  wc.emit('destroyed')
  expect(await offers()).toEqual([])
})

test('copy needs owner approval, expires only unchanged clipboard text and respects profile boundaries', async () => {
  const { act, list, confirm } = await service()
  const entry = { do: 'add', site: 'example.test/path', username: 'reader', password: 'sample', note: 'note' }
  expect(await act({ ...entry, site: 'file:///x' })).toEqual({ failed: 'bad_site' })
  expect(await act(entry)).toEqual({})
  const [item] = (await list()).logins
  expect(item!.origin).toBe(origin)
  const copy = { do: 'copy', id: item!.id }
  expect(await act({ ...copy, profile: 'other' })).toEqual({ failed: 'unavailable' })
  confirm.mockResolvedValueOnce(false)
  expect(await act(copy)).toEqual({ failed: 'denied' })
  expect(clipboard.writeText).not.toHaveBeenCalled()
  vi.mocked(clipboard.readText).mockResolvedValueOnce('different').mockResolvedValueOnce('sample')
  await act(copy)
  await vi.advanceTimersByTimeAsync(60000)
  expect(clipboard.clear).not.toHaveBeenCalled()
  await act(copy)
  expect(clipboard.writeText).toHaveBeenCalledWith('sample')
  await vi.advanceTimersByTimeAsync(60000)
  expect(clipboard.clear).toHaveBeenCalledOnce()
  expect(await act({ do: 'removeAll' })).toEqual({})
  expect(confirm).toHaveBeenLastCalledWith(expect.any(String), true)
  expect((await list()).logins).toEqual([])
})

test('picker stays above a low field and rejects a selection if navigation changed its origin', async () => {
  const { passwords, act, list, emit, mainFrame, win, unfilled } = await service()
  await act({ do: 'add', site: origin, username: 'reader', password: 'sample', note: '' })
  await passwords.act({ do: 'prefs', confirmFill: true })
  const id = (await list()).logins[0]!.id
  const choice = Promise.withResolvers<string>()
  const contents = Object.assign(new EventEmitter(), {
    setWindowOpenHandler: vi.fn(),
    isDestroyed: () => false,
    loadURL: async () => {},
    executeJavaScript: vi.fn().mockReturnValueOnce(choice.promise).mockResolvedValue(id),
  })
  const view = { webContents: contents, setBorderRadius: vi.fn(), setBounds: vi.fn() }
  vi.mocked(WebContentsView).mockImplementation(function () {
    return Object.assign(view, {} as Electron.WebContentsView)
  })
  const focus = {
    say: 'focus',
    focus: { field: 'name', box: { x: 700, y: 700, width: 40, height: 30 }, viewport: 800 },
  }
  emit(focus)
  await setImmediate()
  const bounds = view.setBounds.mock.calls[0]![0]
  expect(bounds.x + bounds.width).toBe(420)
  expect(bounds.y + bounds.height).toBeLessThan(390)
  expect(contents.executeJavaScript.mock.calls[0]![0]).not.toContain('sample')
  mainFrame.origin = 'https://other.test'
  choice.resolve(id)
  await setImmediate()
  expect(win.contentView.removeChildView).toHaveBeenCalledWith(view)
  expect(mainFrame.send).not.toHaveBeenCalled()
  mainFrame.origin = origin
  emit(focus)
  await setImmediate()
  expect(mainFrame.send).toHaveBeenCalledWith(PASSWORD_FILL, {
    field: 'name',
    username: 'reader',
    password: 'sample',
    id: expect.any(String),
  })
  const request = mainFrame.send.mock.calls[0]![1]
  emit({ say: 'filled', id: 'old', ok: false })
  expect(unfilled).not.toHaveBeenCalled()
  emit({ say: 'filled', id: request.id, ok: false })
  expect(unfilled).toHaveBeenCalledExactlyOnceWith('tab')
})
