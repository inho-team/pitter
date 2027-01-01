import { test, expect, vi, beforeEach } from 'vitest'
import { shell } from 'electron'
import { openExternalLink } from '../src/open-external.js'

vi.mock('electron', () => ({ shell: { openExternal: vi.fn(async () => {}) } }))
const openExternal = vi.mocked(shell.openExternal)
beforeEach(() => openExternal.mockClear())

test('hands a web address to the system', async () => {
  await expect(openExternalLink('https://example.com/a')).resolves.toBe(true)
  expect(openExternal).toHaveBeenCalledWith('https://example.com/a')
})

test('keeps anything that is not a web address away from the system', async () => {
  for (const value of [
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    'FILE:///etc/passwd',
    ' https://example.com',
    'https://me:secret@example.com/a',
    'ms-settings:privacy-microphone',
    undefined,
  ])
    await expect(openExternalLink(value), String(value)).resolves.toBe(false)
  expect(openExternal).not.toHaveBeenCalled()
})

test('opens a system settings screen only where the caller allows its scheme', async () => {
  await expect(openExternalLink('ms-settings:privacy-microphone', ['ms-settings:'])).resolves.toBe(true)
  expect(openExternal).toHaveBeenLastCalledWith('ms-settings:privacy-microphone')
  await expect(openExternalLink('ms-windows-store://downloadsandupdates', ['ms-windows-store:'])).resolves.toBe(true)
  await expect(
    openExternalLink('x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone', [
      'x-apple.systempreferences:',
    ]),
  ).resolves.toBe(true)
  await expect(openExternalLink('ms-settings:privacy-microphone', ['ms-windows-store:'])).resolves.toBe(false)
})

test('reports a link the system refused', async () => {
  openExternal.mockRejectedValueOnce(new Error('no handler'))
  await expect(openExternalLink('https://example.com/a')).resolves.toBe(false)
})
