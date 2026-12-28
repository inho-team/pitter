// @vitest-environment jsdom
import React from 'react'
import { expect, test, vi } from 'vitest'
import { render } from './native'

const credentials = { origin: 'https://host.invalid', token: 'phone', deviceName: 'Test' }
vi.mock('../src/connection/provider', () => ({
  useConnection: () => ({ session: { kind: 'paired', credentials }, phase: { kind: 'connected' } }),
}))
let web
vi.mock('react-native-webview', () => ({
  WebView: (props) => {
    web = props
    return null
  },
}))
test('the app opens the common Studio with only a one-use ticket and blocks external navigation', async () => {
  const request = vi.fn(async () => Response.json({ ticket: 'a'.repeat(64) }))
  vi.stubGlobal('fetch', request)
  const { default: Studio } = await import('../app/studio')
  await render(<Studio />)
  expect(request.mock.calls[0][0]).toBe(credentials.origin + '/api/v1/video/studio-ticket')
  expect(web.source.headers).toEqual({ 'X-Pitter-Studio': 'a'.repeat(64) })
  expect(new URL(web.source.uri).pathname).toBe('/studio')
  expect(JSON.stringify(web.source)).not.toContain(credentials.token)
  expect(web.onShouldStartLoadWithRequest({ url: 'https://elsewhere.invalid/studio' })).toBe(false)
  expect(web.onShouldStartLoadWithRequest({ url: web.source.uri })).toBe(true)
})
