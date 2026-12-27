import { beforeEach, expect, test, vi } from 'vitest'
import {
  hapticsOn,
  saveHapticsOn,
  codeFont,
  codeWrap,
  knowledgeTold,
  lockSettings,
  pushOn,
  savedSkin,
  saveAppLock,
  saveCodeFont,
  saveCodeWrap,
  saveKnowledgeTold,
  savePushOn,
  saveTerminalFont,
  terminalFont,
  saveUpdateSnooze,
  updateSnooze,
} from '../src/state/device-prefs'

let raw: string | null
const write = vi.fn((name: string, text: string) => {
  if (name === 'prefs.json') raw = text
})
vi.mock('../src/state/device-storage', () => ({
  deviceStorage: { readPrefs: () => raw, write: (name: string, text: string) => write(name, text) },
}))
beforeEach(() => {
  vi.resetModules()
  raw = null
  write.mockClear()
})
test('first launch defaults do not create a preferences file merely by reading', () => {
  expect(terminalFont()).toBe(13)
  expect(codeFont()).toBe(13)
  expect(codeWrap()).toBe(false)
  expect(knowledgeTold()).toBe(false)
  expect(pushOn()).toBe(false)
  expect(savedSkin()).toBe('pitter')
  expect(lockSettings()).toEqual({ enabled: false, damaged: false })
  expect(write).not.toHaveBeenCalled()
})
test.each([11, 15, 12.5, '12', null, true, {}, [14]])(
  'nonstandard font %j falls back independently in each editor',
  (value) => {
    raw = JSON.stringify({ terminalFont: value, codeFont: 14 })
    expect(terminalFont()).toBe(13)
    expect(codeFont()).toBe(14)
    raw = JSON.stringify({ terminalFont: 12, codeFont: value })
    expect(terminalFont()).toBe(12)
    expect(codeFont()).toBe(13)
  },
)
test('preferences round trip independently without erasing future keys or a lock', () => {
  raw = JSON.stringify({ future: { nested: 1 }, skin: 'navy' })
  saveAppLock(true)
  saveTerminalFont(12)
  saveCodeFont(14)
  saveCodeWrap(true)
  savePushOn(true)
  saveKnowledgeTold()
  expect(JSON.parse(raw)).toEqual({
    future: { nested: 1 },
    skin: 'navy',
    appLock: true,
    terminalFont: 12,
    codeFont: 14,
    codeWrap: true,
    push: true,
    knowledgeTold: true,
  })
  expect(pushOn()).toBe(true)
  expect(knowledgeTold()).toBe(true)
  expect(codeWrap()).toBe(true)
  savePushOn(false)
  expect(lockSettings()).toEqual({ enabled: true, damaged: false })
  expect(pushOn()).toBe(false)
  expect(savedSkin()).toBe('navy')
})
test('non-boolean opt-ins stay off even when a malformed lock value requires protection', () => {
  raw = JSON.stringify({ appLock: 'false', codeWrap: 1, push: 'true', knowledgeTold: [] })
  expect(lockSettings()).toEqual({ enabled: true, damaged: true })
  expect(codeWrap()).toBe(false)
  expect(pushOn()).toBe(false)
  expect(knowledgeTold()).toBe(false)
  expect(write).not.toHaveBeenCalled()
})
test('a broken file defaults only non-security preferences and must be backed up before repair', () => {
  raw = '{"appLock":true,'
  expect(lockSettings()).toEqual({ enabled: true, damaged: true })
  expect(terminalFont()).toBe(13)
  expect(codeFont()).toBe(13)
  expect(savedSkin()).toBe('pitter')
  expect(pushOn()).toBe(false)
  write.mockImplementationOnce(() => {
    throw new Error('no backup space')
  })
  expect(() => saveAppLock(false)).toThrow('no backup space')
  expect(write).toHaveBeenCalledExactlyOnceWith('prefs.json.damaged', raw)
  expect(lockSettings().enabled).toBe(true)
})
test('skin starts from the legacy preference and publishes successful changes exactly once', async () => {
  raw = JSON.stringify({ skin: 'sea', appLock: true })
  const { skin } = await import('../src/state/skin')
  expect(skin.get()).toBe('blue')
  const heard = vi.fn(() => skin.get())
  const off = skin.subscribe(heard)
  skin.pick('blue')
  expect(write).not.toHaveBeenCalled()
  skin.pick('purple')
  expect(heard).toHaveReturnedWith('purple')
  expect(savedSkin()).toBe('purple')
  off()
  skin.pick('white')
  expect(heard).toHaveBeenCalledOnce()
  expect(lockSettings().enabled).toBe(true)
})
test('a failed skin save does not switch the visible theme', async () => {
  raw = JSON.stringify({ skin: 'black' })
  const { skin } = await import('../src/state/skin')
  const heard = vi.fn()
  const off = skin.subscribe(heard)
  write.mockImplementationOnce(() => {
    throw new Error('full')
  })
  expect(() => skin.pick('navy')).toThrow('full')
  expect(skin.get()).toBe('black')
  expect(heard).not.toHaveBeenCalled()
  off()
})
test('haptics are opt-out and survive other preference saves', () => {
  expect(hapticsOn()).toBe(true)
  saveHapticsOn(false)
  savePushOn(true)
  expect(hapticsOn()).toBe(false)
  saveHapticsOn(true)
  expect(hapticsOn()).toBe(true)
})

test('snoozing an update preserves the lock and ignores malformed reminders', () => {
  raw = JSON.stringify({ appLock: true, updateSnooze: { id: 'a', until: 'tomorrow' } })
  expect(updateSnooze()).toBeUndefined()
  const next = { id: 'a', until: 12345 }
  saveUpdateSnooze(next)
  expect(updateSnooze()).toEqual(next)
  expect(lockSettings().enabled).toBe(true)
})
