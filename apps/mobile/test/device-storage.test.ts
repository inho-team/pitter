import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { AppLock } from '../src/state/app-lock'

let dir: string
let file: string
let interrupt: boolean
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pitter-mobile-'))
  file = join(dir, 'prefs.json')
  interrupt = false
  vi.resetModules()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

vi.mock('expo', () => ({
  requireNativeModule: () => ({
    readPrefs: () => (existsSync(file) ? readFileSync(file, 'utf8') : null),
    write(name: string, text: string) {
      const path = join(dir, name)
      writeFileSync(path + '.tmp', interrupt ? text.slice(0, 4) : text)
      if (interrupt) throw Error('disk full')
      renameSync(path + '.tmp', path)
    },
  }),
}))
vi.mock('expo-file-system', () => {
  class Directory {
    path: string
    constructor(base: string | Directory, name: string) {
      this.path = join(typeof base === 'string' ? base : base.path, name)
    }
    get exists() {
      return existsSync(this.path)
    }
    create() {
      mkdirSync(this.path)
    }
  }
  return {
    Paths: { document: dir },
    Directory,
    File: class extends Directory {
      textSync() {
        return readFileSync(this.path, 'utf8')
      }
      delete() {
        unlinkSync(this.path)
      }
    },
  }
})

test.each(['{"appLock":', '[]', 'null', '{"appLock":"false"}', ''])(
  'damage starts locked and survives unrelated saves: %s',
  async (raw) => {
    writeFileSync(file, raw)
    const prefs = await import('../src/state/device-prefs')
    expect(new AppLock(prefs.lockSettings().enabled).locked()).toBe(true)
    expect(prefs.lockSettings().damaged).toBe(true)
    prefs.saveCodeWrap(true)
    expect(readFileSync(file + '.damaged', 'utf8')).toBe(raw)
    expect(prefs.lockSettings()).toEqual({ enabled: true, damaged: false })
  },
)

test('only absence uses first-run defaults, and unreadable files cannot be overwritten', async () => {
  const prefs = await import('../src/state/device-prefs')
  expect(prefs.lockSettings()).toEqual({ enabled: false, damaged: false })
  mkdirSync(file)
  expect(prefs.lockSettings()).toEqual({ enabled: true, damaged: true })
  expect(() => prefs.saveAppLock(false)).toThrow()
})

test('old keys and a prior lock survive interrupted replacement and restart', async () => {
  writeFileSync(file, '{"push":true,"extra":42}')
  const prefs = await import('../src/state/device-prefs')
  expect(prefs.lockSettings().enabled).toBe(false)
  prefs.saveAppLock(true)
  prefs.saveTerminalFont(14)
  interrupt = true
  expect(() => prefs.saveAppLock(false)).toThrow()
  vi.resetModules()
  const again = await import('../src/state/device-prefs')
  expect(again.lockSettings().enabled).toBe(true)
  expect(again.pushOn()).toBe(true)
  expect(again.terminalFont()).toBe(14)
  expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ extra: 42 })
})

test('unsent text and edits survive interrupted replacement, restart and explicit removal', async () => {
  writeFileSync(join(dir, 'drafts.json'), '[["chat","old"]]')
  const { drafts, editDraft } = await import('../src/state/device-drafts')
  expect(drafts.get('chat')).toBe('old')
  drafts.set('chat', 'first')
  drafts.save()
  const edit = editDraft('file')
  const first = { base: 'original', version: '1', text: 'first' }
  edit.write(first)
  interrupt = true
  drafts.set('chat', 'second')
  drafts.save()
  edit.write({ ...first, text: 'second' })
  expect(drafts.get('chat')).toBe('second')
  vi.resetModules()
  const again = await import('../src/state/device-drafts')
  expect(again.drafts.get('chat')).toBe('first')
  expect(again.editDraft('file').read()).toEqual(first)
  again.drafts.clear()
  again.editDraft('file').remove()
  expect(edit.exists()).toBe(false)
  expect(existsSync(join(dir, 'drafts.json'))).toBe(false)
})
