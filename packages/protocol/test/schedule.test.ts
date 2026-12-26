import { describe, expect, it } from 'vitest'
import { ScheduleChange, occurs, changeSchedule, type ScheduleItem } from '../src/index.js'

const item: ScheduleItem = {
  title: 'Review',
  date: '2026-01-31',
  time: '09:30',
  end: '10:00',
  repeat: 'once',
  note: '',
  ticketId: '',
  alert: false,
  done: [],
}
const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const other = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const revision = 3
const state = { revision, zone: 'Asia/Seoul', items: [{ ...item, id }] }
describe('schedule.ts', () => {
  it('allows untimed entries and a single scheduled target', () => {
    for (const patch of [{ time: '', end: '' }, { workflowId: 'w' }, { memberId: 'm' }, { alert: true }])
      expect(ScheduleChange.safeParse({ revision, item: { ...item, ...patch } }).success).toBe(true)
    expect(ScheduleChange.safeParse({ revision, remove: id }).success).toBe(true)
  })
  it.each([
    { workflowId: 'w', memberId: 'm' },
    { time: '', end: '', alert: true },
    { time: '', end: '', memberId: 'm' },
    { time: '', end: '', workflowId: 'w' },
    { time: '' },
    { end: '09:29' },
    { end: '09:30' },
    { date: '2026-02-29' },
    { title: ' ' },
  ])('rejects invalid entry %j', (patch) => {
    expect(ScheduleChange.safeParse({ revision, item: { ...item, ...patch } }).success).toBe(false)
  })
  it.each(['once', 'daily', 'weekly', 'monthly'] as const)('starts %s on the given date', (repeat) => {
    expect(occurs({ ...item, repeat }, item.date)).toBe(true)
    expect(occurs({ ...item, repeat }, '2025-12-31')).toBe(false)
  })
  it('uses calendar dates without moving month-end appointments', () => {
    expect(occurs(item, '2026-02-01')).toBe(false)
    expect(occurs({ ...item, repeat: 'daily' }, '2026-02-01')).toBe(true)
    expect(occurs({ ...item, repeat: 'weekly' }, '2026-02-07')).toBe(true)
    expect(occurs({ ...item, repeat: 'weekly' }, '2026-02-08')).toBe(false)
    expect(occurs({ ...item, repeat: 'monthly' }, '2026-04-30')).toBe(false)
    expect(occurs({ ...item, repeat: 'monthly' }, '2026-03-31')).toBe(true)
  })
  it('refuses stale changes and missing targets without allocating an id', () => {
    const unexpected = () => {
      throw new Error('unexpected allocation')
    }
    expect(changeSchedule(state, { revision: 2, item }, unexpected)).toBeUndefined()
    expect(changeSchedule(state, { revision, remove: other }, unexpected)).toBeUndefined()
    expect(changeSchedule(state, { revision, item: { ...item, id: other } }, unexpected)).toBeUndefined()
  })
  it('adds, updates in place and removes without modifying preceding snapshots', () => {
    const added = changeSchedule(state, { revision, item }, () => other)!
    const edited = { ...item, id, title: 'Rescheduled' }
    const updated = changeSchedule(added, { revision: 4, item: edited }, () => other)!
    const removed = changeSchedule(updated, { revision: 5, remove: other }, () => other)
    expect(removed).toEqual({ zone: state.zone, revision: 6, items: [edited] })
    expect(updated.items).toEqual([edited, { ...item, id: other }])
    expect(added.items).toEqual([
      { ...item, id },
      { ...item, id: other },
    ])
    expect(state.items).toEqual([{ ...item, id }])
    expect(item).not.toHaveProperty('id')
  })
})
