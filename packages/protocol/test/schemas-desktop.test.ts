import { describe, expect, it } from 'vitest'
import {
  UNLOCK_HEADER,
  CUT_HEADER,
  UNLOCK_MS,
  LOG_LEVELS,
  defaultDesktopOptions,
  delayChoices,
  historyProviders,
  historyRanges,
  AdminPin,
  PasskeyCreated,
  PasskeyAssertion,
  HostSummary,
  AddHostRequest,
  StopPortRequest,
  RunCliUpdateRequest,
  LogSource,
  LogRequest,
  AwakeSetting,
  DesktopOptions,
  HistoryQuery,
  CalendarChange,
} from '../src/index.js'

describe('admin-lock.ts', () => {
  it('keeps cut and unlock headers distinct and grants ten minutes', () => {
    expect(UNLOCK_HEADER).toBe('x-pitter-unlock')
    expect(CUT_HEADER).toBe('x-pitter-cut')
    expect(UNLOCK_MS).toBe(600000)
  })
  it('AdminPin permits leading zeros and requires six digits', () => {
    expect(AdminPin.safeParse({ pin: '000001' }).success).toBe(true)
    expect(AdminPin.safeParse({ pin: '12345' }).success).toBe(false)
    expect(AdminPin.safeParse({ pin: '12345a' }).success).toBe(false)
  })
  it('AdminPin limits the length to twelve', () => {
    expect(AdminPin.safeParse({ pin: '1'.repeat(12) }).success).toBe(true)
    expect(AdminPin.safeParse({ pin: '1'.repeat(13) }).success).toBe(false)
  })
  const data = { id: 'a', clientData: 'b', authData: 'c' }
  const created = { ...data, publicKey: 'key' }
  it('PasskeyCreated allows ES256', () => {
    expect(PasskeyCreated.safeParse({ ...created, alg: -7 }).success).toBe(true)
    expect(PasskeyCreated.safeParse({ ...created, alg: 7 }).success).toBe(false)
  })
  it('PasskeyCreated allows RS256', () => {
    expect(PasskeyCreated.safeParse({ ...created, alg: -257 }).success).toBe(true)
    expect(PasskeyCreated.safeParse({ ...created, alg: -258 }).success).toBe(false)
  })
  it('PasskeyAssertion requires a bounded signature', () => {
    expect(PasskeyAssertion.safeParse({ ...data, signature: 'sig' }).success).toBe(true)
    expect(PasskeyAssertion.safeParse(data).success).toBe(false)
    expect(PasskeyAssertion.safeParse({ ...data, signature: 'a'.repeat(8193) }).success).toBe(false)
  })
})
describe('hosts.ts', () => {
  const host = { id: 'h', name: 'test', isLocal: true, state: 'connected' }
  it('HostSummary restricts connection states', () => {
    expect(HostSummary.safeParse(host).success).toBe(true)
    expect(HostSummary.safeParse({ ...host, state: 'offline' }).success).toBe(false)
  })
  it('HostSummary uses a false-only marker for disabled terminals', () => {
    expect(HostSummary.safeParse({ ...host, daemon: { state: 'connected', terminals: false } }).success).toBe(true)
    expect(HostSummary.safeParse({ ...host, daemon: { state: 'connected', terminals: true } }).success).toBe(false)
  })
  it('AddHostRequest requires a name and pairing code', () => {
    expect(AddHostRequest.safeParse({ name: 'test', pairingCode: 'code' }).success).toBe(true)
    expect(AddHostRequest.safeParse({ name: ' ', pairingCode: 'code' }).success).toBe(false)
    expect(AddHostRequest.safeParse({ name: 'test', pairingCode: '' }).success).toBe(false)
  })
})
describe('machine.ts', () => {
  it('StopPortRequest requires positive integer process ids', () => {
    expect(StopPortRequest.safeParse({ pid: 1, port: 1 }).success).toBe(true)
    expect(StopPortRequest.safeParse({ pid: 0, port: 1 }).success).toBe(false)
    expect(StopPortRequest.safeParse({ pid: 1.5, port: 1 }).success).toBe(false)
  })
  it('StopPortRequest checks the TCP port range', () => {
    expect(StopPortRequest.safeParse({ pid: 42, port: 65535 }).success).toBe(true)
    expect(StopPortRequest.safeParse({ pid: 42, port: 65536 }).success).toBe(false)
    expect(StopPortRequest.safeParse({ pid: 42, port: 0 }).success).toBe(false)
  })
  it('RunCliUpdateRequest allows only agent identifiers', () => {
    expect(RunCliUpdateRequest.safeParse({ agent: 'codex' }).success).toBe(true)
    expect(RunCliUpdateRequest.safeParse({ agent: 'tool --arg' }).success).toBe(false)
    expect(RunCliUpdateRequest.safeParse({ agent: 'a'.repeat(41) }).success).toBe(false)
  })
})
describe('logs.ts', () => {
  it('lists supported log levels', () => expect(LOG_LEVELS).toEqual(['debug', 'info', 'warn', 'error']))
  it('LogSource requires a device id for system logs', () => {
    expect(LogSource.safeParse({ kind: 'device', deviceId: 'h', system: true }).success).toBe(true)
    expect(LogSource.safeParse({ kind: 'device', system: true }).success).toBe(false)
  })
  it('LogSource requires a page id for browser logs', () => {
    expect(LogSource.safeParse({ kind: 'page', pageId: 'p' }).success).toBe(true)
    expect(LogSource.safeParse({ kind: 'page', pageId: '' }).success).toBe(false)
  })
  const source = { kind: 'app' }
  it('LogRequest validates the cursor', () => {
    expect(LogRequest.safeParse({ source, after: 0 }).success).toBe(true)
    expect(LogRequest.safeParse({ source, after: -1 }).success).toBe(false)
    expect(LogRequest.safeParse({ source, after: 0.5 }).success).toBe(false)
  })
})
describe('awake.ts', () => {
  it('AwakeSetting requires a known mode and explicit screen choice', () => {
    expect(AwakeSetting.safeParse({ mode: 'agents', screen: false }).success).toBe(true)
    expect(AwakeSetting.safeParse({ mode: 'always', screen: false }).success).toBe(false)
    expect(AwakeSetting.safeParse({ mode: 'on' }).success).toBe(false)
  })
})
describe('desktop-options.ts', () => {
  it('DesktopOptions validates defaults and update modes', () => {
    expect(DesktopOptions.safeParse(defaultDesktopOptions).success).toBe(true)
    expect(DesktopOptions.safeParse({ ...defaultDesktopOptions, automaticUpdateMode: 'always' }).success).toBe(false)
  })
  it.each(delayChoices)('allows advertised delay %i', (updateDelayDays) => {
    expect(DesktopOptions.safeParse({ ...defaultDesktopOptions, updateDelayDays }).success).toBe(true)
  })
  it('rejects unlisted delay values', () => {
    expect(DesktopOptions.safeParse({ ...defaultDesktopOptions, updateDelayDays: 2 }).success).toBe(false)
  })
})
describe('usage-history.ts', () => {
  it.each(historyProviders)('allows every history range for %s', (provider) => {
    for (const range of historyRanges)
      expect(HistoryQuery.safeParse({ op: 'read', provider, range, scope: 'orca' }).success).toBe(true)
  })
  const read = { op: 'read', provider: 'codex', scope: 'all', range: '7d' }
  it('HistoryQuery limits ranges and providers', () => {
    expect(HistoryQuery.safeParse(read).success).toBe(true)
    expect(HistoryQuery.safeParse({ ...read, range: '1d' }).success).toBe(false)
    expect(HistoryQuery.safeParse({ ...read, provider: 'other' }).success).toBe(false)
  })
  it('HistoryQuery requires an explicit tracking choice', () => {
    expect(HistoryQuery.safeParse({ op: 'track', provider: 'codex', enabled: false }).success).toBe(true)
    expect(HistoryQuery.safeParse({ op: 'track', provider: 'codex' }).success).toBe(false)
  })
})
describe('calendar.ts', () => {
  const event = { title: 'Review', date: '2026-01-30', time: '09:30', end: '10:00', note: '', repeat: 'once' }
  const create = { type: 'create', event }
  it('CalendarChange allows all-day events only without an end time', () => {
    expect(CalendarChange.safeParse({ ...create, event: { ...event, time: '', end: '' } }).success).toBe(true)
    expect(CalendarChange.safeParse({ ...create, event: { ...event, time: '' } }).success).toBe(false)
  })
  it('CalendarChange requires a later end time', () => {
    expect(CalendarChange.safeParse(create).success).toBe(true)
    expect(CalendarChange.safeParse({ ...create, event: { ...event, end: '09:30' } }).success).toBe(false)
    expect(CalendarChange.safeParse({ ...create, event: { ...event, end: '' } }).success).toBe(false)
  })
  const target = { id: 'event', version: 'v1' }
  const recurring = { ...event, repeat: 'daily' }
  it('CalendarChange only creates recurring events', () => {
    expect(CalendarChange.safeParse({ ...create, event: recurring }).success).toBe(true)
    expect(CalendarChange.safeParse({ type: 'update', ...target, event: recurring }).success).toBe(false)
  })
  it('CalendarChange requires a version for updates', () => {
    expect(CalendarChange.safeParse({ type: 'update', ...target, event }).success).toBe(true)
    expect(CalendarChange.safeParse({ type: 'update', id: 'event', event }).success).toBe(false)
  })
  it('CalendarChange rejects stray data when deleting', () => {
    expect(CalendarChange.safeParse({ type: 'delete', ...target }).success).toBe(true)
    expect(CalendarChange.safeParse({ type: 'delete', ...target, event }).success).toBe(false)
  })
})
