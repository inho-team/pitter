import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import {
  WINDOWS_APP_ID,
  isFileOf,
  isRemoteMode,
  sameOrigin,
  loadRemote,
  normalizeServerUrl,
  saveRemote,
} from '../src/remote.js'

test.each(['win32', 'darwin'])('%s starts locally unless remote mode is selected', (platform) => {
  const file = join(mkdtempSync(join(tmpdir(), 'pitter-mode-')), 'remote.json')
  expect(isRemoteMode(platform, {}, file)).toBe(false)
  expect(isRemoteMode(platform, { PITTER_REMOTE: '1' }, file)).toBe(true)
  expect(isRemoteMode(platform, { PITTER_REMOTE_URL: 'https://host.test' }, file)).toBe(true)
  saveRemote(file, 'https://host.test')
  expect(isRemoteMode(platform, {}, file)).toBe(platform === 'win32')
  expect(isRemoteMode(platform, { PITTER_REMOTE: '0' }, file)).toBe(false)
  saveRemote(file, loadRemote(file), false)
  expect(isRemoteMode(platform, {}, file)).toBe(false)
  saveRemote(file, loadRemote(file), true)
  saveRemote(file, 'https://new.test')
  expect(isRemoteMode(platform, {}, file)).toBe(true)
  expect(loadRemote(file)).toBe('https://new.test')
})

test('accepts only https addresses, and http only for localhost in tests', () => {
  expect(normalizeServerUrl('mac.tail1.ts.net:47843')).toEqual({ url: 'https://mac.tail1.ts.net:47843' })
  expect(normalizeServerUrl(' https://mac.tail1.ts.net:47843/pair?code=x ')).toEqual({
    url: 'https://mac.tail1.ts.net:47843',
  })
  expect(normalizeServerUrl('http://127.0.0.1:47801')).toEqual({ url: 'http://127.0.0.1:47801' })
  expect(normalizeServerUrl('http://localhost:47801')).toEqual({ url: 'http://localhost:47801' })
  expect(normalizeServerUrl('http://mac.tail1.ts.net:47843')).toHaveProperty('error')
  expect(normalizeServerUrl('file:///etc/passwd')).toHaveProperty('error')
  expect(normalizeServerUrl('')).toHaveProperty('error')
  expect(normalizeServerUrl('not a url at all')).toHaveProperty('error')
})

test('reads the saved address again and treats a broken file as missing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'krill-remote-'))
  const file = join(dir, 'remote.json')
  expect(loadRemote(file)).toBeUndefined()
  saveRemote(file, 'https://mac.tail1.ts.net:47843')
  expect(loadRemote(file)).toBe('https://mac.tail1.ts.net:47843')
  saveRemote(file, undefined)
  expect(loadRemote(file)).toBeUndefined()
})

test('the Windows notification AUMID equals the appId of the installed shortcut', () => {
  const yml = readFileSync(join(import.meta.dirname, '../electron-builder.yml'), 'utf8')
  // A Windows checkout may have CRLF line endings.
  expect(yml.split(/\r?\n/)).toContain(`appId: ${WINDOWS_APP_ID}`)
})

test('origins must be exactly equal, not equal by prefix', () => {
  expect(sameOrigin('https://mac.ts.net/x', 'https://mac.ts.net')).toBe(true)
  expect(sameOrigin('https://mac.ts.net.evil.com/', 'https://mac.ts.net')).toBe(false)
  expect(sameOrigin('https://mac.ts.net:8443/', 'https://mac.ts.net')).toBe(false)
  expect(sameOrigin('not a url', 'https://mac.ts.net')).toBe(false)
  expect(sameOrigin(undefined, 'https://mac.ts.net')).toBe(false)
})

test('the connection screen IPC accepts only that file in the app', () => {
  const page = 'file:///app/assets/connect.html'
  expect(isFileOf('file:///app/assets/connect.html?error=unreachable', page)).toBe(true)
  expect(isFileOf('file:///tmp/evil.html', page)).toBe(false)
  expect(isFileOf('https://mac.ts.net/', page)).toBe(false)
  expect(isFileOf(undefined, page)).toBe(false)
})

test('keeps the code when an address with a registration code is entered', () => {
  expect(normalizeServerUrl('https://mac.ts.net:47843/pair?code=ABCD2345')).toEqual({
    url: 'https://mac.ts.net:47843',
    pairCode: 'ABCD2345',
  })
})
