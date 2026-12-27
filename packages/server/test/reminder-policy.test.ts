import { expect, test, vi } from 'vitest'
import {
  defaultRules,
  defaultTriggers,
  alertText,
  appAlertText,
  triggerKinds,
  type AssistantRules,
  type PendingAsk,
  type ScheduleItem,
} from '@pitter/protocol'
import { Personal } from '../src/teams/personal.js'
import { pushPayload } from '../src/remote/push.js'
import { Attention } from '../src/remote/attention.js'
import { AssistantTriggers } from '../src/schedule/assistant-triggers.js'
import { remind } from '../src/schedule/schedule.js'
import {
  preferences,
  paused,
  sharedSettings,
  readRules,
  snooze,
  snoozes,
  type SettingsStore,
} from '../src/storage/assistant-rules.js'

const day = '2026-01-04'
const at = (time: string, date = day) => new Date(date + 'T' + time)
function rig(rules: Partial<AssistantRules> = {}) {
  const data = new Map<string, string>()
  const store: SettingsStore = {
    getSetting: (key, fallback) => (data.has(key) ? JSON.parse(data.get(key)!) : fallback),
    setSetting: (key, value) => {
      data.set(key, JSON.stringify(value))
    },
  }
  store.setSetting(preferences, { ...defaultRules, enabled: true, ...rules })
  const sent: string[] = []
  const tick = (date: Date, triggers?: AssistantTriggers) =>
    remind(store, date, (text, kind) => sent.push(kind + ' ' + text), undefined, undefined, triggers)
  return { store, sent, tick }
}
function event(time: string, date = day): ScheduleItem {
  return {
    id: 'one',
    title: 'hidden',
    date,
    time,
    repeat: 'once',
    done: [],
    end: '',
    note: '',
    ticketId: '',
    alert: false,
  }
}

test('stored assistant hours migrate until explicit shared hours override them', () => {
  const { store, tick, sent } = rig({ from: '20:00', until: '09:30', digest: true, at: '07:30' })
  expect(sharedSettings(store).notify.quiet).toMatchObject({ from: '20:00', until: '09:30' })
  store.setSetting('pitter.settings', { notify: { dnd: true, quiet: { from: '19:30', until: '08:30', days: [6] } } })
  expect(readRules(store)).toMatchObject({ from: '19:30', until: '08:30' })
  tick(at('08:29:59'))
  expect(sent).toEqual([])
  tick(at('08:30'))
  tick(at('08:31'))
  expect(sent).toEqual(['digest 0'])
})

test('missed digest and upcoming slots catch up once, spaced by a full minute, subject to cap', () => {
  const { store, tick, sent } = rig({ upcoming: true, digest: true, at: '07:00', limit: 3 })
  store.setSetting('pitter.schedule', { items: [event('08:13'), event('08:14'), event('08:15'), event('07:59')] })
  tick(at('07:59'))
  tick(at('08:00:15'))
  tick(at('08:01:14'))
  expect(sent).toEqual(['digest 3'])
  tick(at('08:01:15'))
  tick(at('08:02:15'))
  tick(at('08:03:15'))
  expect(sent).toEqual(['digest 3', 'upcoming 08:13', 'upcoming 08:14'])
})

test('15-minute boundary and cross-midnight occurrence are not replayed', () => {
  const { store, tick, sent } = rig({ upcoming: true, from: '00:00', until: '00:00' })
  store.setSetting('pitter.schedule', { items: [event('00:10', '2026-01-05')] })
  tick(at('23:54:59'))
  expect(sent).toEqual([])
  tick(at('23:55'))
  tick(at('00:00', '2026-01-05'))
  expect(sent).toEqual(['upcoming 00:10'])
})

test.each([
  ['hour', '2026-01-04T11:00'],
  ['today', '2026-01-05T00:00'],
  ['week', '2026-01-05T00:00'],
] as const)('expires %s at the exact server boundary', (duration, end) => {
  const { store } = rig()
  let now = at('10:00').getTime()
  const attention = new Attention(() => now, store)
  const ref = { hostId: 'h', sessionId: 's' }
  attention.mute('h', 'worktree', 'w', duration)
  attention.mute('h', 'session', 's', duration)
  snooze(store, { op: 'snooze', target: 'digest', duration }, now)
  now = new Date(end).getTime() - 1
  expect(attention.muted(ref)).toBe(true)
  expect(attention.muted({ ...ref, sessionId: 'other' }, 'w')).toBe(true)
  expect(snoozes(store, now).digest).toBe(now + 1)
  now++
  expect(attention.muted(ref, 'w')).toBe(false)
  expect(snoozes(store, now)).toEqual({})
})

test('event and kind snoozes suppress only matching notifications and resume on expiry', () => {
  const { store, tick, sent } = rig({ upcoming: true, digest: true })
  store.setSetting('pitter.schedule', { items: [event('10:12')] })
  for (const target of ['event:one', 'digest'])
    snooze(store, { op: 'snooze', target, duration: 'hour' }, at('09:00').getTime())
  tick(at('09:59'))
  expect(sent).toEqual([])
  tick(at('10:00'))
  tick(at('10:01'))
  expect(sent).toEqual(['digest 1', 'upcoming 10:12'])
})

test.each(triggerKinds)('%s observes thresholds, privacy, pause, cooldown, resolution and daily cap', (kind) => {
  const start = at('08:00').getTime()
  const { store, tick, sent } = rig({ limit: 10 })
  const stop = vi.fn()
  const ref = { hostId: 'h', sessionId: 's' }
  const pending: PendingAsk[] = [
    { ...ref, item: { id: 'q', revision: 1, kind: 'question', text: 'private' } },
    { ...ref, item: { id: 'a', revision: 1, kind: 'approval', text: 'private' } },
  ]
  const watch = vi.fn((listener: (asks: PendingAsk[]) => void) => {
    listener(pending)
    return stop
  })
  let active = true
  const triggers = new AssistantTriggers({
    asks: { watch },
    attention: { muted: () => false },
    watcher: {
      hosts: () => ['h'],
      list: () =>
        active
          ? [
              {
                ...ref,
                status: kind === 'stalledWork' ? 'working' : 'attention',
                worktreeId: 'w',
                updatedAt: start,
                lastMessage: 'private',
              },
            ]
          : [],
    },
    tickets: {
      snapshot: () => ({
        tickets: [
          {
            id: 't',
            title: 'private',
            status: 'todo',
            assigneeId: active ? null : 'user',
            createdAt: start,
            updatedAt: start,
          },
        ],
      }),
    },
  })
  const run = (offset: number) => tick(new Date(start + offset), triggers)
  run(0)
  expect(watch).not.toHaveBeenCalled()
  store.setSetting(preferences, {
    ...defaultRules,
    enabled: true,
    limit: 10,
    triggers: { ...defaultTriggers, [kind]: { enabled: true, minutes: 1, cooldown: 3, limit: 2 } },
  })
  run(0)
  run(59999)
  expect(sent).toEqual([])
  store.setSetting(paused, day)
  run(60000)
  expect(sent).toEqual([])
  store.setSetting(paused, '')
  run(60000)
  run(239999)
  const count = kind === 'staleAsk' ? '2' : '1'
  expect(sent).toEqual([kind + ' ' + count])
  run(240000)
  run(420000)
  expect(sent).toHaveLength(2)
  for (const lang of ['ko', 'en'] as const)
    for (const render of [alertText, appAlertText]) {
      const alert = { kind: 'phone' as const, assistant: kind, tag: 't', detail: count, name: 'private' }
      expect(render(lang, alert).body).toContain(count)
      expect(JSON.stringify(render(lang, { ...alert, detail: 'private' }))).not.toContain('private')
    }
  expect(JSON.stringify(store.getSetting('assistant.triggerHistory', {}))).not.toContain('private')
  active = false
  run(421000)
  expect(store.getSetting('assistant.triggerHistory', null)).toEqual({})
  triggers.close()
  expect(stop).toHaveBeenCalledTimes(kind === 'staleAsk' ? 1 : 0)
})

test('a Monday week snooze lasts until next Monday and can be cancelled early', () => {
  const { store } = rig()
  const monday = at('14:30', '2026-01-05').getTime()
  snooze(store, { op: 'snooze', target: 'idleTicket', duration: 'week' }, monday)
  expect(snoozes(store, monday).idleTicket).toBe(at('00:00', '2026-01-12').getTime())
  snooze(store, { op: 'snooze', target: 'idleTicket', duration: 'off' }, monday + 1)
  expect(snoozes(store, monday + 1)).toEqual({})
})

test('ongoing work restarts its wait on change and shares quiet time, snoozes and budget with digest', () => {
  const { store, tick, sent } = rig({
    at: '09:00',
    digest: true,
    limit: 2,
    triggers: { ...defaultTriggers, stalledWork: { enabled: true, minutes: 2, cooldown: 1, limit: 5 } },
  })
  const work = {
    hostId: 'h',
    sessionId: 's',
    worktreeId: 'w',
    status: 'working' as const,
    updatedAt: at('06:00').getTime(),
    lastMessage: 'first',
  }
  const triggers = new AssistantTriggers({
    asks: { watch: () => () => {} },
    watcher: { hosts: () => ['h'], list: () => [work] },
    attention: { muted: () => false },
    tickets: { snapshot: () => ({ tickets: [] }) },
  })
  const run = (time: string) => tick(at(time), triggers)
  run('07:59')
  snooze(store, { op: 'snooze', target: 'stalledWork', duration: 'hour' }, at('08:00').getTime())
  run('08:00')
  expect(sent).toEqual([])
  run('08:59')
  run('09:00')
  work.lastMessage = 'second'
  run('09:01')
  run('09:02:59')
  expect(sent).toEqual(['digest 0'])
  run('09:03')
  run('09:04')
  expect(sent).toEqual(['digest 0', 'stalledWork 1'])
})

test('push sanitization retains numeric reminder counts only', () => {
  for (const level of ['minimal', 'summary', 'detail'] as const) {
    const render = (detail: string) =>
      pushPayload({ kind: 'phone', tag: 'test', assistant: 'staleAsk', detail, name: 'private' }, 'en', level)
    expect(JSON.parse(render('17')).body.includes(': 17')).toBe(level !== 'minimal')
    expect(render('17 private')).not.toContain('private')
  }
})

test('shared quiet time and digest snooze gate both briefing reads before reserving separate slots', async () => {
  const { store } = rig({ digest: true, evening: true })
  const briefing = vi.fn(async () => [])
  const send = vi.fn()
  const run = (time: string) => remind(store, at(time), send, undefined, { mail: { briefing } })
  store.setSetting('pitter.settings', { notify: { quiet: { from: '07:00', until: '09:00', days: [0] } } })
  run('08:00')
  snooze(store, { op: 'snooze', target: 'digest', duration: 'hour' }, at('08:30').getTime())
  run('09:00')
  expect(briefing).not.toHaveBeenCalled()
  run('09:30')
  run('20:00')
  run('20:01')
  expect(briefing).toHaveBeenCalledTimes(2)
  expect(store.getSetting('assistant.alertLedger', null)).toMatchObject({ sent: ['digest', 'evening'] })
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))
})

test('legacy rule edits preserve trigger choices and the evening briefing', () => {
  const triggers = { ...defaultTriggers, staleAsk: { ...defaultTriggers.staleAsk, enabled: true } }
  const { store } = rig({ evening: true, eveningAt: '18:30', triggers })
  const personal = new Personal(store)
  personal.change({
    op: 'rules',
    rules: { enabled: true, upcoming: true, digest: false, at: '09:00', from: '22:00', until: '08:00', limit: 2 },
  })
  expect(personal.read().rules).toMatchObject({ upcoming: true, evening: true, eveningAt: '18:30', triggers })
})

test('a briefing that finishes during quiet hours cannot send a late notification', async () => {
  const { store } = rig({ digest: true, from: '22:00', until: '08:00' })
  const send = vi.fn()
  const briefing = vi.fn(async () => [])
  vi.useFakeTimers({ now: at('21:59:59') })
  try {
    remind(store, new Date(), send, undefined, { mail: { briefing } })
    expect(briefing).toHaveBeenCalledOnce()
    vi.setSystemTime(at('22:00'))
    await vi.advanceTimersByTimeAsync(0)
    expect(send).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
})

test.each([
  [1, 1],
  [2, 2],
])('lowering the daily limit to %i during an evening briefing allows %i total alerts', async (limit, expected) => {
  const { store } = rig({ digest: true, evening: true, limit: 3 })
  const send = vi.fn()
  const briefing = vi.fn(async () => [])
  remind(store, at('09:00'), send)
  expect(send).toHaveBeenCalledOnce()
  remind(store, at('20:00'), send, undefined, { mail: { briefing } })
  expect(briefing).toHaveBeenCalledOnce()
  store.setSetting(preferences, { ...readRules(store), limit })
  await new Promise<void>((resolve) => setImmediate(resolve))
  expect(send).toHaveBeenCalledTimes(expected)
})
