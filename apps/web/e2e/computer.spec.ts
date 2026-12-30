import { expect, test } from '@playwright/test'
import { unlockedPhone } from './test-phone.js'

test.skip(!process.env.PITTER_E2E_HOST, 'Needs a local test project.')

test('an unlocked phone cannot turn on app control on the Mac', async ({ request }) => {
  const phone = await unlockedPhone(request)
  const state = async () => (await phone.read('/computer')).json()
  expect(await state()).toEqual({ on: false })
  const result = await phone.post('/computer', {})
  expect([403, 404]).toContain(result.status())
  expect(await state()).toEqual({ on: false })
})
