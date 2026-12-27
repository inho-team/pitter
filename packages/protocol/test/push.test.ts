import { expect, test } from 'vitest'
import {
  appAlertText,
  DEFAULT_SETTINGS,
  PushSubscribeInput,
  alertAllowed,
  alertText,
  type PitterSettings,
} from '../src/index.js'

const at = (h: number, m = 0) => new Date(2026, 11, 19, h, m)
const withNotify = (n: Partial<PitterSettings['notify']>): PitterSettings => ({
  ...DEFAULT_SETTINGS,
  notify: { ...DEFAULT_SETTINGS.notify, ...n },
})

test('do not disturb blocks from 23:00 until before 08:00', () => {
  const s = withNotify({ dnd: true })
  expect(alertAllowed(s, 'needsYou', at(22, 59))).toBe(true)
  expect(alertAllowed(s, 'needsYou', at(23, 0))).toBe(false)
  expect(alertAllowed(s, 'phone', at(7, 59))).toBe(false)
  expect(alertAllowed(s, 'needsYou', at(8, 0))).toBe(true)
  expect(alertAllowed(s, 'approval', at(23))).toBe(true)
  expect(alertAllowed(s, 'test', at(2, 0))).toBe(true)
})

test('blocks items that are off, and always sends Phone alert and tests', () => {
  const off = withNotify({ needsYou: false, workDone: false, inbox: false, pushPr: false })
  for (const k of ['needsYou', 'workDone', 'inbox', 'pushPr'] as const) expect(alertAllowed(off, k, at(12))).toBe(false)
  expect(alertAllowed({ ...off, usage: { ...off.usage, alert80: false } }, 'alert80', at(12))).toBe(false)
  expect(alertAllowed(off, 'phone', at(12))).toBe(true)
  expect(alertAllowed(off, 'test', at(12))).toBe(true)
  expect(alertAllowed(DEFAULT_SETTINGS, 'pushPr', at(12))).toBe(false)
  expect(alertAllowed(DEFAULT_SETTINGS, 'needsYou', at(12))).toBe(true)
})

test('writes the text in the device language', () => {
  expect(alertText('en', { kind: 'needsYou', name: 'Seoha', tag: 't' })).toEqual({
    title: 'Seoha needs you',
    body: 'Open Pitter to answer.',
  })
  expect(alertText('ko', { kind: 'needsYou', name: '서하', tag: 't' }).title).toBe('서하 님이 기다려요')
  expect(alertText('ko', { kind: 'phone', detail: 'PIT-1 끝', tag: 't' })).toEqual({
    title: 'Pitter',
    body: 'PIT-1 끝',
  })
  for (const lang of ['en', 'ko'] as const)
    for (const kind of ['needsYou', 'workDone', 'inbox', 'pushPr', 'alert80', 'phone', 'test'] as const) {
      const t = alertText(lang, { kind, name: 'A', detail: 'B', tag: 'x' })
      expect(t.title.length).toBeGreaterThan(0)
      expect(t.body.length).toBeGreaterThan(0)
    }
})

test('a subscription accepts only an https address and keys', () => {
  const ok = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
    keys: { p256dh: 'BAbc_-', auth: 'xyz' },
    lang: 'ko',
  }
  expect(PushSubscribeInput.safeParse(ok).success).toBe(true)
  expect(PushSubscribeInput.safeParse({ ...ok, endpoint: 'http://x.test/a' }).success).toBe(false)
  expect(PushSubscribeInput.safeParse({ ...ok, keys: { p256dh: 'a b', auth: 'x' } }).success).toBe(false)
  expect(PushSubscribeInput.safeParse({ ...ok, lang: 'fr' }).success).toBe(false)
  expect(PushSubscribeInput.safeParse({ ...ok, extra: 1 }).success).toBe(false)
})

test('localized app copy only discloses the selected context', () => {
  for (const lang of ['ko', 'en'] as const)
    for (const kind of [
      'workDone',
      'needsYou',
      'failed',
      'approval',
      'phone',
      'inbox',
      'pushPr',
      'prChecks',
      'prPassed',
      'bell',
      'test',
      'alert80',
    ] as const) {
      const a = {
        kind,
        tag: 't',
        name: 'secret',
        detail: 'secret',
        context: { project: 'Demo', branch: 'feat/push', agent: 'Codex', summary: 'First\nSecond\nThird\nFourth' },
      }
      const minimal = appAlertText(lang, a, 'minimal')
      expect(JSON.stringify(minimal)).not.toMatch(/Demo|First|secret/)
      if (kind === 'workDone')
        expect(minimal).toEqual(
          lang === 'en'
            ? { title: 'An agent finished', body: 'Open Pitter to see the result.' }
            : { title: '에이전트가 일을 마쳤어요', body: 'Pitter를 열어 결과를 보세요.' },
        )
      const summary = appAlertText(lang, a)
      expect(summary).toEqual(appAlertText(lang, a, 'summary'))
      const detail = appAlertText(lang, a, 'detail')
      if (['needsYou', 'workDone', 'failed'].includes(kind)) {
        expect(summary.title).toContain('[Demo · feat/push]')
        expect(summary.body).toBe('Codex · First')
        expect(detail.body).toBe('Codex · First\nSecond\nThird')
      } else expect([summary, detail]).toEqual([minimal, minimal])
    }
  expect(alertAllowed(withNotify({ failed: false }), 'failed', at(12))).toBe(false)
})

test('notification limits preserve emoji and combining marks', () => {
  const segmenter = new Intl.Segmenter()
  for (const level of ['summary', 'detail'] as const) {
    const result = appAlertText(
      'en',
      { kind: 'workDone', tag: 'x', context: { project: '👩‍💻'.repeat(150), summary: 'e\u0301'.repeat(410) } },
      level,
    )
    expect([...segmenter.segment(result.title)].length).toBeLessThanOrEqual(120)
    expect(result.title).toMatch(/👩‍💻…\] Done$/)
    expect(result.body).toBe('e\u0301'.repeat(level === 'summary' ? 199 : 299) + '…')
  }
})

test('overnight quiet time belongs to the start day and only urgent requests opt through', () => {
  const s = withNotify({ dnd: true, quiet: { from: '21:15', until: '06:30', days: [5] } })
  for (const [day, h, m, allowed] of [
    [18, 21, 14, true],
    [18, 21, 15, false],
    [19, 6, 29, false],
    [19, 6, 30, true],
    [19, 23, 0, true],
  ] as const)
    expect(alertAllowed(s, 'phone', new Date(2026, 11, day, h, m))).toBe(allowed)
  const urgent = withNotify({ ...s.notify, urgent: true })
  expect(alertAllowed(urgent, 'needsYou', at(5))).toBe(true)
  expect(alertAllowed(urgent, 'workDone', at(5))).toBe(false)
  expect(alertAllowed(withNotify({ ...s.notify, needsYou: false }), 'approval', at(5))).toBe(false)
  for (const kind of [
    'needsYou',
    'workDone',
    'inbox',
    'prChecks',
    'prPassed',
    'pushPr',
    'bell',
    'alert80',
    'phone',
  ] as const)
    expect(alertAllowed(withNotify({ ...s.notify, bell: true, pushPr: true, prPassed: true }), kind, at(5))).toBe(false)
})

test('daytime quiet periods include the start and exclude the end', () => {
  const quiet = { from: '12:00', until: '13:00', days: [6] }
  const s = withNotify({ dnd: true, quiet })
  expect(alertAllowed(s, 'phone', at(12))).toBe(false)
  expect(alertAllowed(s, 'phone', at(13))).toBe(true)
  expect(alertAllowed(withNotify({ dnd: true, quiet: { ...quiet, until: '12:00' } }), 'phone', at(12))).toBe(true)
})

test('only validated assistant counts and times appear in non-minimal phone previews', () => {
  const phone = { kind: 'phone', tag: 't' } as const
  for (const lang of ['ko', 'en'] as const) {
    for (const [assistant, detail] of [
      ['digest', '3'],
      ['upcoming', '14:00'],
    ] as const) {
      const notice = { ...phone, assistant, detail }
      for (const level of ['summary', 'detail'] as const) {
        expect(appAlertText(lang, notice, level)).toEqual(alertText(lang, notice))
        expect(appAlertText(lang, notice, level).body).toContain(detail)
        expect(appAlertText(lang, { ...notice, detail: 'secret' }, level).body).not.toContain('secret')
        expect(appAlertText(lang, { ...phone, detail: 'secret' }, level).body).not.toContain('secret')
      }
      expect(appAlertText(lang, notice, 'minimal').body).not.toContain(detail)
    }
  }
})

test('daily briefings keep calendar and mail totals off the lock screen', () => {
  const a = {
    kind: 'phone',
    assistant: 'digest',
    tag: 'daily',
    detail: '12',
    briefing: { pitter: 12, calendar: 34, mail: { unread: 56, accounts: 78 } },
  } as const
  for (const lang of ['ko', 'en'] as const) {
    expect(alertText(lang, a).body).toMatch(/12.*34.*56.*78/)
    expect(appAlertText(lang, a).body).toContain('12')
    expect(appAlertText(lang, a).body).not.toMatch(/34|56|78/)
    expect(appAlertText(lang, a, 'minimal').body).not.toMatch(/\d/)
    expect(alertText(lang, { ...a, level: 'minimal' }).body).not.toMatch(/\d/)
  }
})
