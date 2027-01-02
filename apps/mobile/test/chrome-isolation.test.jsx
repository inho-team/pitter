// @vitest-environment jsdom
import React from 'react'
import { beforeEach, expect, test, vi } from 'vitest'
import { Box, Empty, Modal, content, render, route } from './native'

// The boundary stands in for NativeRecovery so the test reads which slot caught the failure.
vi.mock('../src/ui/error-boundary', async () => {
  const { boundaryFor, localLog } = await import('@pitter/recovery')
  const log = localLog({ read: () => '[]', write: () => {}, clear: () => {} }, '1.0.0')
  const Boundary = boundaryFor(React.Component)
  return {
    log,
    NativeRecovery: ({ root, quiet, children }) => {
      const area = root ? 'root' : quiet ? 'chrome' : 'screen'
      return (
        <Boundary area={area} log={log} fallback={() => <span>caught:{area}</span>}>
          {children}
        </Boundary>
      )
    },
  }
})

let broken = false
vi.mock('../src/ui/rail', () => ({
  Rail: () => {
    if (broken) throw new TypeError('rail render')
    return <span>rail</span>
  },
}))

vi.mock('../src/ui/bug-report', () => ({ BugReport: Empty, ReportHosts: React.createContext(undefined) }))
vi.mock('expo', () => ({ requireOptionalNativeModule: () => null }))
vi.mock('../src/state/device-storage', () => ({ deviceStorage: { readPrefs: () => null, write: () => {} } }))
vi.mock('expo-updates', () => ({
  isEnabled: false,
  isEmbeddedLaunch: true,
  createdAt: null,
  checkForUpdateAsync: vi.fn(async () => ({ isAvailable: false })),
  fetchUpdateAsync: vi.fn(),
  reloadAsync: vi.fn(),
  useUpdates: vi.fn(() => ({ isUpdatePending: false })),
}))
vi.mock('../src/connection/provider', () => ({
  appVersion: '1.2.3',
  ConnectionProvider: Box,
  useConnection: () => ({
    session: { kind: 'paired', credentials: { deviceName: 'Test phone', origin: 'https://host.invalid' } },
    leave: vi.fn(),
    phase: { kind: 'connected' },
    lists: { hosts: [], trees: {} },
  }),
}))
vi.mock('../src/ui/app-lock', () => ({
  appLock: { locked: false },
  AppLockGate: Box,
  CoveredModal: Modal,
  AppLockCard: Empty,
}))
vi.mock('../src/ui/push', () => ({ PushListener: () => <span>listener</span>, PushCard: Empty }))
vi.mock('../src/ui/columns', () => ({
  useSide: () => false,
  WindowInsetsProvider: Box,
  StripProvider: Box,
  ColumnsProvider: Box,
  SidePane: Box,
  WorkPane: Box,
  usePlace: () => ({ list: 'index' }),
}))
vi.mock('../app/(tabs)/index', () => ({ default: () => <span>home list</span> }))
vi.mock('../app/(tabs)/activity', () => ({ default: Empty }))
vi.mock('../app/(tabs)/dms', () => ({ default: Empty }))
vi.mock('../app/(tabs)/more', () => ({ default: Empty }))
vi.mock('../app/tickets', () => ({ default: Empty }))

let Layout
beforeEach(async () => {
  vi.resetModules()
  broken = false
  route.width = 1000
  ;({ default: Layout } = await import('../app/_layout'))
})

const routes = () => Array.from(document.querySelectorAll('[data-route]'), (el) => el.dataset.route)

test('a failing rail leaves the screens and the rest of the chrome in place', async () => {
  broken = true
  await render(<Layout />)
  expect(content()).toContain('caught:chrome')
  expect(content()).not.toContain('caught:root')
  expect(content()).not.toContain('rail')
  expect(content()).toContain('listener')
  expect(routes()).toContain('(tabs)')
})

test('the rail renders inside its own boundary while nothing fails', async () => {
  await render(<Layout />)
  expect(content()).toContain('rail')
  expect(content()).not.toContain('caught:')
})
