// @vitest-environment jsdom
import React from 'react'
import { expect, test, vi } from 'vitest'
import { render } from './native'

const offered = new Date(2026, 0, 3, 15, 4)
vi.mock('expo-updates', () => ({ isEmbeddedLaunch: false, createdAt: new Date(2026, 0, 2, 15, 4) }))
vi.mock('../src/updates', () => ({ useUpdateAction: () => ({}) }))

test('update dates follow the app language', async () => {
  // The shared setup uses English. Replace it before the screens load.
  vi.doMock('../src/i18n', () => ({ lang: 'ko', t: (key) => key }))
  const { UpdateFact } = await import('../src/ui/update')
  const { UpdateBanner } = await import('../src/ui/update-banner')
  await render(
    <>
      <UpdateFact />
      <UpdateBanner update={{ availableUpdate: { createdAt: offered } }} later={vi.fn()} onHeight={vi.fn()} />
    </>,
  )
  const text = document.body.textContent
  expect(text).toContain('2026. 1. 2. 오후 3:04')
  expect(text).toContain(offered.toLocaleDateString('ko'))
})
