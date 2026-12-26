// @vitest-environment jsdom
import React from 'react'
import { expect, test, vi } from 'vitest'
import { click, content, findButton, openURL, render, router } from './native'

test('the demo can be inspected, completed and reset without a connection', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const { default: Tour } = await import('../app/tour')
  await render(<Tour />)
  expect(content()).toContain('status.need')
  expect(findButton('tour.run')).toBeUndefined()
  await click('tour.review')
  expect(content()).toContain('+ return []')
  await click('tour.run')
  expect(content()).toContain('status.done')
  await click('tour.hide')
  expect(content()).not.toContain('+ return []')
  await click('tour.reset')
  expect(content()).toContain('status.need')
  expect(content()).not.toContain('tour.done')
  router.canGoBack = () => false
  await click('tour.exit')
  expect(router.replace).toHaveBeenCalledWith('/connect')
  delete router.canGoBack
  expect(fetch).not.toHaveBeenCalled()
  expect(openURL).not.toHaveBeenCalled()
})

test.each(['ko', 'en'])('the %s policy stays readable when launching the browser fails', async (lang) => {
  vi.resetModules()
  const { translator } = await import('../src/i18n/text')
  const t = translator(lang)
  vi.doMock('../src/i18n', () => ({ lang, t }))
  const { default: Privacy } = await import('../app/privacy')
  await render(<Privacy />)
  expect(openURL).not.toHaveBeenCalled()
  openURL.mockRejectedValueOnce(new Error('no browser'))
  await click(t('privacy.online'))
  expect(openURL).toHaveBeenCalledWith('https://pitter.iknow.run/privacy' + (lang === 'ko' ? '' : '#en'))
  expect(content()).toContain(t('privacy.failed'))
  expect(content()).toContain(t('privacy.removeBody'))
  openURL.mockResolvedValueOnce(undefined)
  await click(t('privacy.online'))
  expect(content()).not.toContain(t('privacy.failed'))
  vi.doUnmock('../src/i18n')
})
