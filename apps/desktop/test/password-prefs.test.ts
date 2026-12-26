import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createPasswords } from '../src/passwords/index.js'

const warn = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({ app: { whenReady: async () => {} }, dialog: { showMessageBox: warn } }))
let dir: string
let file: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pitter-prefs-'))
  file = join(dir, 'browser-passwords.json')
  warn.mockClear()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function start(confirm = async () => true) {
  const passwords = createPasswords({
    window: () => undefined,
    ko: () => false,
    cipher: undefined,
    file: () => join(dir, 'vault'),
    prefsFile: file,
    owner: { confirm, check: async () => 'none' },
    jarOf: () => 'me',
    offers: () => {},
    unfilled: () => {},
  })
  return {
    list: () => passwords.act({ do: 'list', profile: 'me' }),
    save: (prefs: object) => passwords.act({ do: 'prefs', ...prefs }),
  }
}

test.each(['{"confirmFill":', 'null', '[]', '{"confirmFill":"false"}'])(
  'warns and requires confirmation on damage: %s',
  async (raw) => {
    writeFileSync(file, raw)
    const store = start(async () => false)
    expect(await store.list()).toMatchObject({ prefs: { confirmFill: true } })
    expect(warn).toHaveBeenCalledOnce()
    expect(await store.save({ confirmFill: false })).toEqual({ failed: 'denied' })
    expect(readFileSync(file, 'utf8')).toBe(raw)
  },
)

test('first run, old preferences and restart after overlapping changes', async () => {
  expect(await start().list()).toMatchObject({ prefs: { offer: true, confirmFill: false } })
  writeFileSync(file, '{"offer":false}')
  expect(await start().list()).toMatchObject({ prefs: { offer: false, confirmFill: false } })
  const { promise, resolve } = Promise.withResolvers<boolean>()
  const store = start(() => promise)
  await store.save({ confirmFill: true })
  const pending = store.save({ confirmFill: false })
  await store.save({ offer: true })
  resolve(true)
  await pending
  expect(await start().list()).toMatchObject({ prefs: { offer: true, confirmFill: false } })
  expect(warn).not.toHaveBeenCalled()
  if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
})

test('failed replacement cannot disable confirmation in memory', async () => {
  mkdirSync(file)
  const store = start()
  expect(await store.save({ confirmFill: false })).toEqual({ failed: 'unavailable' })
  expect(await store.list()).toMatchObject({ prefs: { confirmFill: true } })
})
