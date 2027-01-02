import { render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import { mockHistory } from '../src/api/mock-history.js'
import type { HistoryQuery } from '@pitter/protocol'
import type { PitterClient } from '../src/api/client.js'
import { I18nProvider } from '../src/i18n/index.js'
import { scheduleTime } from '../src/settings/automation-time.js'
import { dayLabel } from '../src/settings/day-label.js'
import { UsageHistory } from '../src/settings/UsageHistory.js'

const now = new Date(2027, 0, 2, 12)

test('words a day like the dates beside it and adds another year', () => {
  expect(dayLabel('2027-01-02', 'ko', now)).toBe('1월 2일')
  expect(dayLabel('2026-12-04', 'ko', now)).toBe('2026년 12월 4일')
  expect(dayLabel('2027-01-02', 'en', now)).toBe('Jan 2')
  expect(dayLabel(new Date(2026, 9, 14).getTime(), 'en', now)).toBe('Oct 14, 2026')
  expect(dayLabel('someday', 'en', now)).toBe('someday')
})

test('words a scheduled time the same way in its own zone', () => {
  const at = Date.parse('2027-01-03T00:00:00Z')
  expect(scheduleTime(at, 'Asia/Seoul', 'ko', now.getTime())).toBe('1월 3일 오전 9:00 (Asia/Seoul)')
  expect(scheduleTime(at, 'Nowhere/City', 'en', now.getTime())).toMatch(/^Jan 3, 12:00\sAM \(UTC\)$/)
})

test('usage and cost shows no numeric dates', async () => {
  const client = { history: mockHistory() } as unknown as PitterClient['settings']
  const { container } = render(
    <I18nProvider lang="ko">
      <UsageHistory id="mac" client={client} />
    </I18nProvider>,
  )
  const chart = await screen.findByRole('img', { name: '일별 토큰' })
  expect(container.textContent).toMatch(/집계 시작일 (\d{4}년 )?\d{1,2}월 \d{1,2}일/)
  expect(container.textContent).not.toMatch(/\d{4}-\d\d|\d{4}\. ?\d/)
  expect(chart.firstElementChild!.getAttribute('title')).toMatch(/월 \d{1,2}일 · /)
})

test('a scan that did not finish points to the rescan button', async () => {
  const history = mockHistory()
  const client = {
    history: async (id: string, q: HistoryQuery) => {
      const result = await history(id, q)
      return 'report' in result ? { report: { ...result.report, failed: true } } : result
    },
  } as unknown as PitterClient['settings']
  render(
    <I18nProvider lang="en">
      <UsageHistory id="mac" client={client} />
    </I18nProvider>,
  )
  const [message] = await screen.findAllByText(/The last scan did not finish.* Rescan below\./)
  const rescan = screen.getByRole('button', { name: /^Rescan/ })
  expect(message!.compareDocumentPosition(rescan) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})
