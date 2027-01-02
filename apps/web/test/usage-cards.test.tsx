import type { EngineUsage, UsageWindow } from '@pitter/protocol'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/index.js'
import { DeviceCards } from '../src/settings/UsageBars.js'

const NOW = new Date(2026, 11, 30, 12).getTime()
const HOUR = 3_600_000
beforeEach(() => void vi.useFakeTimers({ now: NOW }))
afterEach(() => void vi.useRealTimers())

const STALE = /Stale or update time unknown/
const NO_FORECAST = 'No run-out estimate yet'
const limit = (kind: UsageWindow['kind'], forecastAt?: number): UsageWindow => ({
  kind,
  usedPercent: 20,
  ...(forecastAt ? { forecastAt } : {}),
})
const engine = (name: EngineUsage['engine'], more: Partial<EngineUsage> = {}): EngineUsage => ({
  engine: name,
  status: 'ok',
  updatedAt: NOW,
  windows: [limit('weekly'), limit('session')],
  ...more,
})
function show(engines: EngineUsage[], compact = false) {
  cleanup()
  return render(
    <I18nProvider lang="en">
      <DeviceCards engines={engines} compact={compact} />
    </I18nProvider>,
  ).container
}

test('says once per device that no limit has a forecast', () => {
  const view = show([engine('claude'), engine('codex')])
  expect(screen.getAllByText(NO_FORECAST)).toHaveLength(1)
  expect(view.querySelector('.usage-card')!.textContent).not.toContain(NO_FORECAST)
})

test('names the limits without a forecast when another limit has one', () => {
  show([engine('claude', { windows: [limit('weekly', NOW + HOUR), limit('session')] }), engine('codex')])
  expect(screen.getByText(/^Projected/).textContent).toMatch(/1:00\sPM$/)
  expect(screen.getAllByText(NO_FORECAST)).toHaveLength(3)
  for (const text of screen.getAllByText(NO_FORECAST)) expect(text.closest('.usage-slots')).not.toBeNull()
})

test('says once that every card is out of date, and marks single cards otherwise', () => {
  const old = { updatedAt: NOW - HOUR }
  show([engine('claude', old), engine('codex', old)])
  expect(screen.getAllByText(STALE)).toHaveLength(1)
  expect(screen.getByText(STALE).closest('.usage-card')).toBeNull()
  show([engine('claude', old), engine('codex')])
  expect(screen.getByText(STALE).closest('.usage-card')!.textContent).toContain('Claude Code')
})

test('says the update time once on the phone, from the oldest reading', () => {
  const view = show([engine('claude', { updatedAt: NOW - HOUR, plan: 'max_5x' }), engine('codex')], true)
  expect([...view.children].map((row) => row.textContent!.replace(/\s+/g, ' ').trim())).toEqual([
    'Stale or update time unknown',
    'Updated Dec 30, 11:00 AM',
    'Claude CodeConnectedMax 5xWeekly limit20%5-hour limit20%',
    'CodexConnectedWeekly limit20%5-hour limit20%',
  ])
})

test('says what to do when one agent could not be read', () => {
  show([engine('claude', { status: 'error', windows: [] }), engine('codex')])
  const text = 'Could not load usage. Check again in a moment.'
  expect(screen.getByText(text).closest('.usage-card')!.textContent).toContain('Claude Code')
})
