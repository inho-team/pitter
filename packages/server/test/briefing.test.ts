import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { alertText, appAlertText, defaultRules, type CalendarEvent } from '@pitter/protocol'
import { expect, test, vi } from 'vitest'
import { openStore } from '../src/storage/store.js'
import { remind } from '../src/schedule/schedule.js'
import { briefingCounts } from '../src/schedule/briefing.js'

const event = (date: string, lastDate = date): CalendarEvent => ({
  id: date,
  version: '1',
  date,
  lastDate,
  title: 'private event',
  note: '',
  time: '',
  end: '',
  repeat: 'once',
  locked: false,
  recurring: false,
})

test('digest reserves one slot before reading only today, with no details on the lock screen', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'briefing-'))
  const db = openStore(dir)
  try {
    const calendar = {
      status: () => ({ connected: true }),
      list: vi.fn(async () => [event('2025-12-31', '2026-01-01'), event('2026-01-02'), event('2025-12-31')]),
      write: vi.fn(),
    }
    const mail = {
      briefing: vi.fn(async () =>
        [2, 3].map((unread) => ({
          id: String(unread),
          label: 'private',
          color: '#123456',
          aiSubjects: false,
          unread,
          recent: [],
        })),
      ),
    }
    const send = vi.fn()
    const tick = () => remind(db, new Date(2026, 0, 1, 20), send, undefined, { calendar, mail })
    db.setSetting('pitter.schedule', {
      revision: 1,
      items: [{ date: '2026-01-01', title: 'private', done: ['2026-01-01'], time: '09:00' }],
    })
    const rules = { ...defaultRules, enabled: true, evening: true, limit: 1 }
    db.setSetting('assistant.alerts', { ...rules, from: '20:00' })
    tick()
    db.setSetting('assistant.alerts', rules)
    db.setSetting('assistant.pause', '2026-01-01')
    tick()
    expect(calendar.list).not.toHaveBeenCalled()
    expect(mail.briefing).not.toHaveBeenCalled()
    db.setSetting('assistant.pause', '')
    tick()
    tick()
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
    expect(calendar.list).toHaveBeenCalledExactlyOnceWith('2026-01')
    expect(calendar.write).not.toHaveBeenCalled()
    expect(mail.briefing).toHaveBeenCalledExactlyOnceWith(0)
    const briefing = { pitter: 1, calendar: 1, mail: { unread: 5, accounts: 2 } }
    expect(send).toHaveBeenCalledWith('1', 'digest', briefing)
    const alert = { kind: 'phone', assistant: 'digest', tag: 'test', briefing } as const
    expect(alertText('ko', alert).body).toContain('안 읽은 메일 5개')
    expect(alertText('en', alert).body).toContain('Google Calendar 1')
    expect(appAlertText('en', alert).body).not.toMatch(/private|5|Calendar/)
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('unavailable sources do not fabricate zero counts', async () => {
  expect(
    await briefingCounts('2026-01-01', 2, {
      calendar: {
        status: () => ({ connected: true }),
        list: async () => {
          throw new Error('offline')
        },
      },
    }),
  ).toEqual({ pitter: 2 })
})
