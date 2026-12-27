import { render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { ApiFailure } from '../src/api/client.js'
import { Cleanup } from '../src/settings/Cleanup.js'
import { fakeClient } from './fake-client.js'

test.each([
  [new ApiFailure({ code: 'locked', message: 'Unlock first.' }), 'Unlock first.'],
  [new TypeError('Failed to fetch'), 'Check your connection'],
] as const)('cleanup explains %s without exception text', async (reason, message) => {
  const { settings } = fakeClient().client
  vi.spyOn(settings, 'cleanup').mockRejectedValue(reason)
  render(<Cleanup client={settings} id="h1" />)
  const alert = (await screen.findByRole('alert')).textContent
  expect(alert).toContain(message)
  expect(alert).not.toMatch(/Error:|TypeError|Failed to fetch/)
})
