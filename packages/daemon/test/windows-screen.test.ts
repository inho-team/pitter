import { rm } from 'node:fs/promises'
import { onTestFinished } from 'vitest'
import { ScreenHub } from '../src/screen-module/hub.js'
import { FakeLauncher } from './fake-helper.js'
import { testDir, waitFor } from './helpers.js'
import { execFileSync } from 'node:child_process'
import { test, expect } from 'vitest'
import { windowsKey } from '../src/screen-module/launcher-windows.js'
import { windowsForm } from '../src/screen-module/windows-form.js'
test('maps only supported keyboard codes', () => {
  expect(windowsKey('KeyA')).toBe(65)
  expect(windowsKey('F10')).toBe(121)
  expect(windowsKey('Lang1')).toBe(21)
  expect(windowsKey('constructor')).toBeUndefined()
  expect(windowsKey('KeyAB')).toBeUndefined()
})
test.skipIf(process.platform !== 'win32')(
  'the Windows screen window compiles without opening a desktop session',
  () => {
    const script = windowsForm.replace('[PitterScreen]::Run()', '[PitterScreen].FullName')
    const output = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      { encoding: 'utf8' },
    )
    expect(output.trim()).toBe('PitterScreen')
  },
)

test('Windows view-only sessions accept independent JPEG frames and reject input', async () => {
  const dir = testDir()
  const launcher = Object.assign(new FakeLauncher(dir), { localConsent: true })
  launcher.hello = { input: false }
  const hub = new ScreenHub({ dir, launcher, log: () => {} })
  onTestFinished(async () => {
    await hub.close()
    for (const h of launcher.helpers) h.quit()
    await rm(dir, { recursive: true, force: true })
  })
  await hub.listen()
  let frames = 0
  let control: boolean | undefined
  const view = hub.add({
    send: (data) => {
      if (data instanceof Uint8Array) frames++
      else if (data.state === 'live') control = data.canControl
    },
    close: () => {},
  })
  await waitFor(() => expect(launcher.helpers[0]?.count('start')).toBe(1))
  launcher.last.frames(1, 1)
  await waitFor(() => expect(frames).toBe(2))
  view.input({ type: 'pointer', x: 0.5, y: 0.5, buttons: 1, clicks: 1 })
  view.input({ type: 'ack', frames: 2 })
  expect(control).toBe(false)
  expect(launcher.last.count('pointer')).toBe(0)
  view.remove()
})
