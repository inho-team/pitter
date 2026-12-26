import { describe, expect, it } from 'vitest'
import {
  preferenceKeys,
  PreferenceFields,
  PREFERENCE_OPTIONS,
  LOCAL_PREFERENCES,
  DEFAULT_PREFERENCES,
  diffEncodings,
  diffEncodingOptions,
  hostPreferenceKeys,
  ansiKeys,
  terminalColorKeys,
  defaultTerminalColors,
  ColorFields,
  HostPreferences,
  HostPreferenceChange,
  DiffEncoding,
  ShellVariableName,
  TerminalColors,
  ThemeColors,
  CleanupRules,
  ProjectCleanup,
  CleanupDraft,
  CleanupReport,
} from '../src/index.js'

describe('preferences.ts', () => {
  it('keeps keys, schemas and defaults in sync', () => {
    expect([...preferenceKeys].sort()).toEqual(Object.keys(PreferenceFields).sort())
    expect([...preferenceKeys].sort()).toEqual(Object.keys(DEFAULT_PREFERENCES).sort())
    expect(preferenceKeys).toEqual(expect.arrayContaining([...LOCAL_PREFERENCES]))
  })
  it.each(preferenceKeys)('accepts defaults and all advertised choices for %s', (key) => {
    const schema = PreferenceFields[key]
    expect(schema.safeParse(DEFAULT_PREFERENCES[key]).success).toBe(true)
    for (const value of PREFERENCE_OPTIONS[key]) expect(schema.safeParse(value).success).toBe(true)
    expect(schema.safeParse(null).success).toBe(false)
  })
  it('DiffEncoding accepts legacy encodings without arbitrary aliases', () => {
    expect(DiffEncoding.safeParse('euckr').success).toBe(true)
    expect(DiffEncoding.safeParse('utf-9').success).toBe(false)
  })
  it('omits the default encoding from diff requests', () => {
    expect(diffEncodings).toContain('utf8')
    expect(diffEncodings).not.toContain('utf-9')
    expect(diffEncodingOptions('utf8', false)).toStrictEqual({ guessFileEncoding: false })
    expect(diffEncodingOptions('shiftjis', true)).toEqual({ fileEncoding: 'shiftjis', guessFileEncoding: true })
  })
})
describe('host-preferences.ts', () => {
  it('does not supply missing values for older hosts', () => {
    expect(HostPreferences.safeParse({}).data).toStrictEqual({})
    expect([...hostPreferenceKeys].sort()).toEqual(Object.keys(HostPreferences.shape).sort())
  })
  it('ShellVariableName rejects digits at the start and hyphens', () => {
    expect(ShellVariableName.safeParse('_A1').success).toBe(true)
    expect(ShellVariableName.safeParse('1A').success).toBe(false)
    expect(ShellVariableName.safeParse('A-B').success).toBe(false)
  })
  it('HostPreferences rejects duplicate shell variable names', () => {
    expect(HostPreferences.safeParse({ shellNames: ['PATH', 'HOME'] }).success).toBe(true)
    expect(HostPreferences.safeParse({ shellNames: ['PATH', 'PATH'] }).success).toBe(false)
  })
  it('HostPreferences validates the default agent surface', () => {
    expect(HostPreferences.safeParse({ agentSurface: 'terminal' }).success).toBe(true)
    expect(HostPreferences.safeParse({ agentSurface: 'browser' }).success).toBe(false)
  })
  it('HostPreferenceChange requires exactly one known value', () => {
    expect(HostPreferenceChange.safeParse({ notifications: false }).success).toBe(true)
    expect(HostPreferenceChange.safeParse({}).success).toBe(false)
    expect(HostPreferenceChange.safeParse({ notifications: false, agentStatus: true }).success).toBe(false)
    expect(HostPreferenceChange.safeParse({ unknown: false }).success).toBe(false)
  })
  it('normalizes bot authors and rejects whitespace in bot names', () => {
    expect(HostPreferenceChange.safeParse({ reviewBots: { author: ' Bot ', isBot: true } }).data).toEqual({
      reviewBots: { author: 'bot', isBot: true },
    })
    expect(HostPreferenceChange.safeParse({ reviewBots: { author: 'a b', isBot: true } }).success).toBe(false)
  })
})
describe('terminal-colors.ts', () => {
  it('accepts each default under its corresponding color field', () => {
    for (const key of Object.keys(ColorFields) as (keyof typeof ColorFields)[]) {
      expect(ColorFields[key].safeParse(defaultTerminalColors[key]).success).toBe(true)
    }
  })
  it('includes each ANSI key exactly once in the full palette', () => {
    expect(new Set(ansiKeys).size).toBe(16)
    expect(new Set(terminalColorKeys).size).toBe(terminalColorKeys.length)
    expect(terminalColorKeys).toEqual(expect.arrayContaining([...ansiKeys]))
  })
  it('TerminalColors permits empty overrides but requires full hex colors', () => {
    expect(TerminalColors.safeParse(defaultTerminalColors.terminalColorOverrides).success).toBe(true)
    expect(TerminalColors.safeParse({ red: '#abc' }).success).toBe(false)
    expect(TerminalColors.safeParse({ invalid: '#112233' }).success).toBe(false)
  })
  const pair = { foreground: '#ffffff', background: '#000000' }
  it('ThemeColors requires both base colors and an ANSI color', () => {
    expect(ThemeColors.safeParse({ ...pair, red: '#ff0000' }).success).toBe(true)
    expect(ThemeColors.safeParse(pair).success).toBe(false)
    expect(ThemeColors.safeParse({ red: '#ff0000' }).success).toBe(false)
  })
})
describe('cleanup-rules.ts', () => {
  const flag = { enabled: true }
  const rules = {
    merged: flag,
    unchanged: { ...flag, afterDays: 1 },
    inactive: { ...flag, afterDays: 3650, action: 'archive' },
    automationRuns: flag,
    orchestrationWorkers: flag,
    keepWhen: 'uncommitted',
  }
  it('CleanupRules limits retention days', () => {
    expect(CleanupRules.safeParse(rules).success).toBe(true)
    expect(CleanupRules.safeParse({ ...rules, unchanged: { ...flag, afterDays: 0 } }).success).toBe(false)
    expect(CleanupRules.safeParse({ ...rules, inactive: { ...rules.inactive, afterDays: 3651 } }).success).toBe(false)
  })
  it('ProjectCleanup requires rules in custom mode', () => {
    expect(ProjectCleanup.safeParse({ mode: 'custom', rules }).success).toBe(true)
    expect(ProjectCleanup.safeParse({ mode: 'custom' }).success).toBe(false)
    expect(ProjectCleanup.safeParse({ mode: 'off', rules }).success).toBe(false)
  })
  const project = { id: 'p', before: null, mode: 'inherit' }
  it('CleanupDraft carries prior settings for project edits', () => {
    expect(CleanupDraft.safeParse({ before: rules, rules, project }).success).toBe(true)
    expect(CleanupDraft.safeParse({ rules, project }).success).toBe(false)
  })
  const run = {
    trigger: 'cli',
    startedAt: 1,
    finishedAt: 2,
    freedBytes: 0,
    counts: { removed: 0, archived: 0, kept: 0, failed: 1 },
    rows: [],
  }
  it('reports error presence without exposing raw text', () => {
    const result = CleanupReport.safeParse({
      running: false,
      nextRunAt: null,
      runs: [run, { ...run, error: 'internal details' }],
    })
    expect(result.data?.runs.map((r) => r.error)).toEqual([false, true])
  })
  it('CleanupReport rejects negative byte counts', () => {
    expect(CleanupReport.safeParse({ running: false, nextRunAt: null, runs: [run] }).success).toBe(true)
    expect(
      CleanupReport.safeParse({ running: false, nextRunAt: null, runs: [{ ...run, freedBytes: -1 }] }).success,
    ).toBe(false)
  })
})
