import type { Session, WebContents } from 'electron'
import { expect, test, vi } from 'vitest'
import { installMainPermissions } from '../src/main-permissions.js'
test('only the active app frame may use clipboard, fullscreen and single-device media', () => {
  const session = {
    setPermissionCheckHandler: vi.fn<Session['setPermissionCheckHandler']>(),
    setPermissionRequestHandler: vi.fn<Session['setPermissionRequestHandler']>(),
  }
  let origin = 'http://127.0.0.1:47800'
  let url = origin + '/app'
  const wc = { isDestroyed: () => false, getURL: () => url } as WebContents
  installMainPermissions(
    session,
    () => wc,
    () => origin,
  )
  const check = session.setPermissionCheckHandler.mock.calls[0]![0]!
  const request = session.setPermissionRequestHandler.mock.calls[0]![0]!
  const frame = { isMainFrame: true, requestingUrl: url }
  expect(check(wc, 'clipboard-read', origin, frame)).toBe(true)
  expect(check(null, 'fullscreen', origin, frame)).toBe(false)
  expect(check({ ...wc } as WebContents, 'fullscreen', origin, frame)).toBe(false)
  expect(check(wc, 'fullscreen', origin, { ...frame, isMainFrame: false })).toBe(false)
  expect(check(wc, 'fullscreen', origin + '0', frame)).toBe(false)
  expect(check(wc, 'geolocation', origin, frame)).toBe(false)
  expect(check(wc, 'media', origin, { ...frame, mediaType: 'audio' })).toBe(true)
  const done = vi.fn()
  request(wc, 'media', done, { ...frame, mediaTypes: ['video'] })
  request(wc, 'media', done, { ...frame, mediaTypes: ['audio', 'video'] })
  request(wc, 'notifications', done, frame)
  request(wc, 'fullscreen', done, { ...frame, requestingUrl: 'https://other.test/' })
  origin = 'https://remote.test'
  request(wc, 'fullscreen', done, frame)
  url = origin + '/chat'
  request(wc, 'fullscreen', done, { ...frame, requestingUrl: url })
  expect(done.mock.calls).toEqual([[true], [false], [false], [false], [false], [true]])
})
