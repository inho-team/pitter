import { expect, test } from 'vitest'
import {
  appAlertText,
  DEFAULT_SETTINGS,
  AppPushInput,
  PushSubscribeInput,
  alertAllowed,
  alertTarget,
  alertText,
  notificationChannel,
  notificationChannels,
  type Alert,
  type AlertKind,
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

test('only an iPhone may name its Apple server, and older apps may leave it out', () => {
  const ios = { platform: 'ios', token: 'ab'.repeat(32), lang: 'en' }
  const android = { platform: 'android', token: 'token:abcdefghijklmnopqrstuvwxyz', lang: 'en' }
  expect(AppPushInput.parse(ios)).toEqual(ios)
  expect(AppPushInput.parse({ ...ios, environment: 'sandbox' })).toMatchObject({ environment: 'sandbox' })
  expect(AppPushInput.safeParse({ ...ios, environment: 'development' }).success).toBe(false)
  expect(AppPushInput.safeParse({ ...android, environment: 'production' }).success).toBe(false)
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
      } else if (['approval', 'phone', 'test', 'alert80'].includes(kind))
        expect([summary, detail]).toEqual([minimal, minimal])
      else expect(summary.title).toContain('[Demo · feat/push]')
      expect(JSON.stringify([summary, detail])).not.toMatch(/secret|Fourth/)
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

const pr = { number: 123, failing: ['CI / test'], failed: 1, total: 5 }
const usage = { host: 'studio', engine: 'Claude', window: 'session', percent: 85 } as const
test.each<[string, Omit<Alert, 'tag'>, [string, string], [string, string]]>([
  [
    'failed checks',
    { kind: 'prChecks', context: { project: 'pitter', branch: 'feat/push', pr } },
    ['[pitter · feat/push #123] ❌ PR 검사 실패', 'CI / test · 5개 중 1개 실패'],
    ['[pitter · feat/push #123] ❌ PR checks failed', 'CI / test · 1 of 5 failed'],
  ],
  [
    'more failed checks than names',
    { kind: 'prChecks', context: { pr: { ...pr, failing: ['a', 'b', 'c'], failed: 5 } } },
    ['[#123] ❌ PR 검사 실패', 'a, b, c 외 2개 · 5개 중 5개 실패'],
    ['[#123] ❌ PR checks failed', 'a, b, c +2 more · 5 of 5 failed'],
  ],
  [
    'passed checks',
    { kind: 'prPassed', context: { project: 'pitter', pr: { ...pr, failing: [], failed: 0 } } },
    ['[pitter · #123] ✅ PR 검사 통과', '검사 5개 통과'],
    ['[pitter · #123] ✅ PR checks passed', '5 passed'],
  ],
  [
    'a workflow question',
    { kind: 'inbox', context: { title: 'nightly', step: 'deploy', summary: 'Ship it?' } },
    ['[nightly] ❓ 승인이 필요해요', 'deploy · Ship it?'],
    ['[nightly] ❓ Approval needed', 'deploy · Ship it?'],
  ],
  [
    'a failed step',
    { kind: 'failed', context: { title: 'nightly', step: 'deploy', summary: 'Exit 1' } },
    ['[nightly] ⚠️ 실패', 'deploy · Exit 1'],
    ['[nightly] ⚠️ Failed', 'deploy · Exit 1'],
  ],
  [
    'a finished step',
    { kind: 'workDone', context: { title: 'nightly', step: 'build' } },
    ['[nightly] 완료', 'build 단계가 끝났어요.'],
    ['[nightly] Done', 'build finished.'],
  ],
  [
    'a push step',
    { kind: 'pushPr', context: { title: 'nightly', step: 'Open PR' } },
    ['[nightly] ⬆️ 올렸어요', 'Open PR'],
    ['[nightly] ⬆️ Pushed', 'Open PR'],
  ],
  [
    'a terminal bell',
    { kind: 'bell', context: { title: 'feat/x', terminal: 'zsh' } },
    ['[feat/x] 🔔 터미널 벨', 'zsh'],
    ['[feat/x] 🔔 Terminal bell', 'zsh'],
  ],
  [
    'a sign-in request',
    { kind: 'needsYou', bot: 'Seoha', ask: 'login', context: { site: 'example.com' } },
    ['[example.com] ❓ 답변 대기', 'Seoha · example.com 로그인을 쓰고 싶어 해요.'],
    ['[example.com] ❓ Needs answer', 'Seoha · Wants to use your example.com sign-in.'],
  ],
  [
    'an app request',
    { kind: 'needsYou', ask: 'use', context: { app: 'Chrome' } },
    ['[Chrome] ❓ 답변 대기', 'Chrome 앱을 조작하고 싶어 해요.'],
    ['[Chrome] ❓ Needs answer', 'Wants to control Chrome.'],
  ],
  [
    'usage',
    { kind: 'alert80', context: { usage } },
    ['studio · Claude 세션 85%', '한도에 거의 닿았어요.'],
    ['studio · Claude session 85%', 'A limit is almost used up.'],
  ],
])('says what %s is about, except at the minimal level', (_, alert, ko, en) => {
  const a = { ...alert, tag: 't' }
  for (const [lang, [title, body]] of [
    ['ko', ko],
    ['en', en],
  ] as const) {
    expect(appAlertText(lang, a)).toEqual({ title, body })
    expect(alertText(lang, a)).toEqual({ title, body })
    expect(appAlertText(lang, a, 'minimal')).toEqual(appAlertText(lang, { ...a, context: undefined }))
  }
})

test('a usage notification gives the local reset date and time', () => {
  const resetsAt = new Date(2026, 11, 19, 18, 5).getTime()
  const a = { kind: 'alert80', tag: 't', context: { usage: { ...usage, resetsAt } } } as const
  expect(appAlertText('ko', a).body).toMatch(/^12\. 19\. 18:05에 초기화돼요\.$/)
  expect(appAlertText('en', a).body).toMatch(/^Resets 12\/19, 18:05\.$/)
  const long = { ...a, context: { usage: { ...usage, host: 'x'.repeat(200) } } }
  expect(appAlertText('en', long).title).toMatch(/… · Claude session 85%$/)
  expect(appAlertText('en', long).title.length).toBeLessThanOrEqual(120)
})

test('every kind has an Android channel', () => {
  const channels: Record<AlertKind, string> = {
    approval: 'approval',
    needsYou: 'needsYou',
    workDone: 'workDone',
    failed: 'failed',
    inbox: 'workflow',
    pushPr: 'workflow',
    prChecks: 'pr',
    prPassed: 'pr',
    bell: 'bell',
    alert80: 'usage',
    phone: 'default',
    test: 'default',
  }
  for (const [kind, id] of Object.entries(channels)) expect(notificationChannel(kind as AlertKind)).toBe(id)
  expect(new Set(Object.values(channels))).toEqual(new Set(notificationChannels))
})

test('targets carry the checks and usage destinations without the displayed text', () => {
  const checksTarget = 'a'.repeat(64)
  expect(alertTarget({ kind: 'prChecks', tag: 't', checksTarget, context: { pr } })).toEqual({ checksTarget })
  expect(alertTarget({ kind: 'alert80', tag: 't', context: { usage } })).toEqual({ usage: true })
})
