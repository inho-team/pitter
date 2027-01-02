import { mkdtempSync, readFileSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { voiceDefaults, type VoiceStatus } from '@pitter/protocol'
import { installVoice } from '../src/global-voice.js'

const fake = vi.hoisted(() => ({
  dir: '',
  settings: async (_event: unknown, _options?: unknown): Promise<VoiceStatus | undefined> => undefined,
  register: vi.fn(() => true),
  unregister: vi.fn(),
  access: vi.fn(() => true),
  mic: vi.fn(() => 'granted'),
  dialog: vi.fn(() => 0),
  display: vi.fn(),
  close: vi.fn(),
  copy: vi.fn(),
  open: vi.fn(),
}))
vi.mock('electron', () => ({
  app: { on: vi.fn(), getPath: () => fake.dir },
  BrowserWindow: { getFocusedWindow: () => null },
  clipboard: { writeText: fake.copy },
  dialog: { showMessageBoxSync: fake.dialog },
  globalShortcut: { register: fake.register, unregister: fake.unregister },
  ipcMain: {
    handle: (_name: string, fn: typeof fake.settings) => {
      fake.settings = fn
    },
    on: vi.fn(),
  },
  shell: { openExternal: fake.open },
  systemPreferences: { isTrustedAccessibilityClient: fake.access, getMediaAccessStatus: fake.mic },
}))
vi.mock('../src/voice-hud.js', () => ({ voiceHud: () => fake.display }))
vi.mock('../src/voice-native.js', () => ({
  macVoice: () => ({ close: fake.close }),
  windowsVoice: async () => ({ close: fake.close }),
}))
const frame = { url: 'https://test.invalid/' }
const sender = { mainFrame: frame }
const event = { sender, senderFrame: frame }
const options = { ...voiceDefaults, host: 'h', enabled: true }
function install(remote = false) {
  const window = { webContents: sender, isFocused: () => true } as Electron.BrowserWindow
  return installVoice(
    fake.dir,
    false,
    remote,
    () => window,
    () => 'https://test.invalid',
  )
}
beforeEach(() => {
  vi.clearAllMocks()
  fake.dir = mkdtempSync(join(tmpdir(), 'pitter-voice-'))
})
afterEach(() => {
  expect(fake.copy).not.toHaveBeenCalled()
  expect(fake.open).not.toHaveBeenCalled()
  rmSync(fake.dir, { recursive: true, force: true })
})
test('disabled by default, ignores subframes and rejects extra persisted fields', async () => {
  install()
  expect((await fake.settings(event))?.registered).toBe(false)
  expect(await fake.settings({ ...event, senderFrame: { ...frame } }, options)).toBeUndefined()
  await fake.settings(event, { ...options, text: 'sensitive' })
  expect(fake.register).not.toHaveBeenCalled()
  expect(readdirSync(fake.dir)).toEqual([])
})
test('permission denial and registration conflict are never reported as enabled', async () => {
  install()
  fake.mic.mockReturnValueOnce('denied')
  expect((await fake.settings(event, options))?.registered).toBe(false)
  expect(fake.register).not.toHaveBeenCalled()
  expect(fake.display).toHaveBeenCalledWith('permissions')
  fake.register.mockReturnValueOnce(false)
  expect((await fake.settings(event, options))?.registered).toBe(false)
  expect(fake.close).toHaveBeenCalledOnce()
  expect((await fake.settings(event, { ...options, key: 'Shift+D' }))?.registered).toBe(true)
  expect(fake.register).toHaveBeenLastCalledWith('CommandOrControl+Shift+D', expect.any(Function))
  await fake.settings(event, voiceDefaults)
  expect(fake.unregister).toHaveBeenCalledExactlyOnceWith('CommandOrControl+Shift+D')
  expect(JSON.parse(readFileSync(join(fake.dir, 'global-voice.json'), 'utf8'))).toEqual(voiceDefaults)
})
test('remote consent is native, forces review and is not persisted', async () => {
  install(true)
  expect((await fake.settings(event, options))?.registered).toBe(false)
  expect(fake.register).not.toHaveBeenCalled()
  fake.dialog.mockReturnValueOnce(1)
  expect(await fake.settings(event, options)).toMatchObject({ registered: true, options: { review: true } })
  expect(readdirSync(fake.dir)).toEqual([])
})

test('a privacy pane that will not open is reported to the screen', async () => {
  install()
  expect(await fake.settings(event, 'microphone')).toBeDefined()
  expect(fake.open).toHaveBeenCalledOnce()
  fake.open.mockRejectedValueOnce(new Error('no handler'))
  await expect(fake.settings(event, 'microphone')).rejects.toThrow()
  // This test opens a pane on purpose, unlike the others the check after each test guards.
  fake.open.mockClear()
})
