import { describe, expect, it } from 'vitest'
import { DaemonFailure, BrowserFailure, daemonFailureIn, browserFailureIn } from '../src/index.js'

describe('errors.ts', () => {
  it.each([
    'unreachable',
    'no_reply',
    'not_linked',
    'terminals_off',
    'shell_unavailable',
    'start_failed',
    'terminal_gone',
    'terminal_ended',
    'bad_size',
    'host_lost',
    'host_timeout',
    'unsupported',
    'failed',
  ])('preserves daemon reason %s', (daemonFailure) => {
    expect(DaemonFailure.safeParse(daemonFailure).success).toBe(true)
    expect(daemonFailureIn({ daemonFailure })).toBe(daemonFailure)
    expect(browserFailureIn({ daemonFailure })).toBeUndefined()
  })
  it.each(['future', 123, null])('maps a present but invalid daemon reason %j to failed', (daemonFailure) => {
    expect(DaemonFailure.safeParse(daemonFailure).success).toBe(false)
    expect(daemonFailureIn({ daemonFailure })).toBe('failed')
  })
})
describe('browser-failure.ts', () => {
  it.each([
    'bad_request',
    'page_closed',
    'stale_ref',
    'not_found',
    'ambiguous',
    'not_actionable',
    'dialog_open',
    'timeout',
    'navigation_failed',
    'script_error',
    'run_ended',
    'user_in_control',
    'waiting_approval',
  ])('preserves browser reason %s', (browserFailure) => {
    expect(BrowserFailure.safeParse(browserFailure).success).toBe(true)
    expect(browserFailureIn({ browserFailure })).toBe(browserFailure)
    expect(daemonFailureIn({ browserFailure })).toBeUndefined()
  })
  it.each(['future', 123, null])('ignores invalid browser reason %j', (browserFailure) => {
    expect(BrowserFailure.safeParse(browserFailure).success).toBe(false)
    expect(browserFailureIn({ browserFailure })).toBeUndefined()
  })
})
it.each([null, undefined, 123, 'timeout', {}, { daemonFailure: undefined }])(
  'ignores absent failure fields on %j',
  (error) => {
    expect(daemonFailureIn(error)).toBeUndefined()
    expect(browserFailureIn(error)).toBeUndefined()
  },
)
