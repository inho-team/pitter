import { expect, test } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { defaultDesktopOptions } from '@pitter/protocol'
import { desktopOptions, releaseAction, verifiedRelease } from '../src/desktop-options.js'

test('changing one desktop setting keeps earlier choices, and invalid entries are rejected', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-options-'))
  try {
    const file = join(dir, 'desktop.json')
    const api = desktopOptions(file)
    expect(api.get()).toEqual(defaultDesktopOptions)
    expect(api.get().updateTrack).toBe('stable')
    api.save({ updateTrack: 'nightly' })
    expect(desktopOptions(file).get().updateTrack).toBe('nightly')
    expect(() => api.save({ updateTrack: 'beta' })).toThrow()
    api.save({ updateTrack: 'stable' })
    api.save({ automaticUpdateMode: 'off', showMenuBarIcon: false })
    api.save({ updateDelayDays: 7 })
    expect(() => api.save({ updateDelayDays: -1 })).toThrow()
    expect(() => api.save({ updateDelayDays: 4 })).toThrow()
    expect(() => api.save({ automaticUpdateMode: 'auto', other: 1 })).toThrow()
    expect(desktopOptions(file).get()).toMatchObject({
      automaticUpdateMode: 'off',
      showMenuBarIcon: false,
      updateDelayDays: 7,
    })
    writeFileSync(file, JSON.stringify({ automaticUpdateMode: 'off', updateDelayDays: 4 }))
    expect(desktopOptions(file).get()).toEqual({ ...defaultDesktopOptions, automaticUpdateMode: 'off' })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
test('downloads automatically only after the set days since release, and a manual check always asks', () => {
  const published = '2026-01-31T22:30:00Z'
  const now = Date.parse(published) + 7 * 86400000
  const auto = { ...defaultDesktopOptions, automaticUpdateMode: 'auto', updateDelayDays: 7 } as const
  expect(releaseAction(auto, published, false, now - 1)).toBe('off')
  expect(releaseAction(auto, published, false, now)).toBe('auto')
  expect(releaseAction(auto, 'invalid', false, now)).toBe('off')
  const install = { ...auto, automaticUpdateMode: 'install' } as const
  expect(releaseAction(install, published, false, now - 1)).toBe('off')
  expect(releaseAction(install, published, false, now)).toBe('auto')
  expect(releaseAction(auto, published, true, now - 1)).toBe('notify')
  expect(releaseAction({ ...auto, automaticUpdateMode: 'off' }, published, true, now)).toBe('notify')
  expect(releaseAction({ ...auto, automaticUpdateMode: 'off' }, published, false, now)).toBe('off')
  expect(releaseAction(defaultDesktopOptions, undefined, false, now)).toBe('notify')
})

test('automatic download still knows the last verified file after a restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-receipt-'))
  try {
    const file = join(dir, 'verified')
    const installer = join(mkdtempSync(join(dir, 'pitter-1.0.0-')), 'pitter-mac-arm64.dmg')
    const first = 'sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    const second = 'sha256:' + '0'.repeat(64)
    const history = () => verifiedRelease(file, dir)
    expect(history().matches(first)).toBe(false)
    writeFileSync(installer, 'abc')
    await history().remember(first, installer, '0.9.0')
    expect(history().matches(first)).toBe(true)
    expect(history().matches(second)).toBe(false)
    expect(history().saved(first)).toBe(installer)
    expect(history().saved(second)).toBeUndefined()
    rmSync(installer)
    expect(history().saved(first)).toBeUndefined()
    // Files written up to 0.5.0 hold only the hash.
    writeFileSync(file, first)
    expect(history().matches(first)).toBe(true)
    expect(history().saved(first)).toBeUndefined()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
