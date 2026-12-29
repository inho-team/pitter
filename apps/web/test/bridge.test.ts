import { afterEach, expect, it, vi } from 'vitest'

const api = { sessionToken: 't', appVersion: '0.4.1', platform: 'win32' }

afterEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  delete window.pitter
  delete window.krill
  vi.resetModules()
})

it('links information an old remote app passed as krill to the new name', async () => {
  window.krill = api
  await import('../src/bridge.js')
  expect(window.pitter).toBe(api)
})

it('does not overwrite information from a new app with the old name', async () => {
  window.pitter = api
  window.krill = { ...api, appVersion: '0.4.0' }
  await import('../src/bridge.js')
  expect(window.pitter).toBe(api)
})

it('moves screen settings saved under the old name and keeps a new value if there is one', async () => {
  localStorage.setItem('krill.lang', 'en')
  localStorage.setItem('krill.panelWidths', '{"left":1}')
  localStorage.setItem('pitter.panelWidths', '{"left":2}')
  localStorage.setItem('other', 'x')
  sessionStorage.setItem('krill.unlock', 'u')
  await import('../src/bridge.js')
  expect({ ...localStorage }).toEqual({ 'pitter.lang': 'en', 'pitter.panelWidths': '{"left":2}', other: 'x' })
  expect({ ...sessionStorage }).toEqual({ 'pitter.unlock': 'u' })
})
