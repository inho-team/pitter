import { render, screen } from '@testing-library/react'
import type { CleanupRules } from '@pitter/protocol'
import { expect, test, vi } from 'vitest'
import { ApiFailure } from '../src/api/client.js'
import { Cleanup, atLevel, levelOf } from '../src/settings/Cleanup.js'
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

test('a cleanup level sets only the rules and never the kept files or an archiving rule', () => {
  const rule = { enabled: false, afterDays: 7 }
  const rules = {
    botWorkspaces: rule,
    merged: rule,
    inactive: { ...rule, enabled: true, action: 'archive' },
    keepWhen: 'any-local-files',
  } as unknown as CleanupRules
  const basic = atLevel(rules, 'basic')
  expect(levelOf(rules)).toBe('custom')
  expect(levelOf(basic)).toBe('basic')
  expect([basic.botWorkspaces?.enabled, basic.merged?.enabled]).toEqual([true, true])
  expect(basic.inactive).toEqual(rules.inactive)
  expect(basic.keepWhen).toBe('any-local-files')
  expect(basic.merged).toMatchObject({ afterDays: 7 })
})
