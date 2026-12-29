import { TimelineComparison, type TimelineEvent, type TimelineStep } from '@pitter/protocol'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { ActionHistory } from '../src/computer/ActionHistory.js'

const chat = { hostId: 'local', sessionId: 'chat' }
const first: TimelineEvent = {
  id: '1',
  chat,
  hostId: 'remote',
  kind: 'type',
  chars: 7,
  segments: 3,
  result: 'verified',
  reason: 'privacy',
  shot: 'withheld',
  at: '2026-01-01T00:00:00Z',
  durationMs: 110,
  app: { id: 'editor', name: 'Editor' },
  front: false,
}
const last: TimelineEvent = { ...first, id: '2', result: 'not_verified', resultCode: 'partial', reason: 'secure' }
function rig(events: TimelineStep[] = [first, last]) {
  const data = { events, count: 2, bytes: 4096, days: 7 }
  const api = {
    page: vi.fn(async () => data),
    clear: vi.fn(async () => {
      events.length = 0
    }),
    clean: vi.fn(async () => {}),
    retain: vi.fn(async () => {}),
  }
  render(<ActionHistory active={false} api={api} chat={chat} />)
  return api
}
test('opens on the newest step, navigates by key and touch, and filters problems', async () => {
  const api = rig()
  fireEvent.click(await screen.findByText('Action history'))
  await screen.findByText('2 / 2')
  expect(api.page).toHaveBeenCalledWith(chat, 200)
  const detail = screen.getByRole('article')
  expect(detail.textContent).toContain('•••• (7 characters)')
  expect(detail.textContent).toContain('Typing stopped early')
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowLeft' })
  expect(detail.textContent).toContain('1 / 2')
  fireEvent.touchStart(detail, { touches: [{ clientX: 222 }] })
  fireEvent.touchEnd(detail, { changedTouches: [{ clientX: 60 }] })
  expect(detail.textContent).toContain('2 / 2')
  fireEvent.click(screen.getByRole('checkbox'))
  expect(detail.textContent).toContain('1 / 1')
  expect(screen.queryByText('Verified')).toBeNull()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
})
test.each([true, false])('requires confirmation before deleting history (all=%s)', async (all) => {
  const api = rig()
  fireEvent.click(await screen.findByText('Action history'))
  fireEvent.click(await screen.findByText(/Manage history/))
  fireEvent.change(screen.getByRole('combobox'), { target: { value: '14' } })
  await waitFor(() => expect(api.retain).toHaveBeenCalledWith('remote', 14))
  fireEvent.click(screen.getByText(all ? 'Delete all history' : 'Delete this chat’s history'))
  expect(api.clear).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Delete permanently'))
  await screen.findByText(/no saved steps/)
  expect(api.clear).toHaveBeenCalledWith(all ? undefined : chat)
})

// Minimal in-memory JPEG markers for jsdom, which does not decode the images.
const masked = {
  masking: 'verified-at-capture',
  before: '/9j/AA==',
  after: '/9j/AQ==',
}
function compared() {
  const { reason: _, ...rest } = first
  return TimelineComparison.parse({ ...rest, id: '64381749-7596-432e-b04f-af75e05ced69', shot: masked })
}
test('compares the selected step, blends with keyboard control and clears images when navigating', async () => {
  rig([last, compared()])
  fireEvent.click(await screen.findByText('Action history'))
  const before = await screen.findByAltText('Before')
  const after = screen.getByAltText('After')
  expect(before.getAttribute('src')).toBe('data:image/jpeg;base64,' + masked.before)
  expect(after.getAttribute('src')).toBe('data:image/jpeg;base64,' + masked.after)
  const toggle = screen.getByRole('button', { name: 'Overlay images' })
  fireEvent.click(toggle)
  expect(after.style.opacity).toBe('0.5')
  const slider = screen.getByRole('slider')
  fireEvent.keyDown(slider, { key: 'ArrowLeft' })
  fireEvent.change(slider, { target: { value: '23' } })
  expect(after.style.opacity).toBe('0.23')
  fireEvent.click(toggle)
  expect(after.style.opacity).toBe('1')
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowLeft' })
  expect(screen.queryAllByRole('img')).toHaveLength(0)
  expect(screen.getByRole('article').textContent).toContain('secure input')
})
test('fails closed on missing masking proof, unexpected content, failure, or invalid data', async () => {
  const entry = compared()
  for (const shot of [
    { ...masked, masking: undefined },
    { ...masked, after: 'https://example.invalid/photo' },
    { ...masked, before: '/9j/' + 'A'.repeat(60_000) },
  ]) {
    expect(TimelineComparison.safeParse({ ...entry, shot }).success).toBe(false)
  }
  expect(TimelineComparison.safeParse({ ...entry, reason: 'locked' }).success).toBe(false)
  expect(TimelineComparison.safeParse({ ...entry, result: 'failed' }).success).toBe(false)
  // Simulate malformed JSON arriving from an older endpoint despite static types.
  Object.assign(entry.shot, { masking: undefined })
  rig([entry])
  fireEvent.click(await screen.findByText('Action history'))
  await screen.findByText(/sensitive content/)
  expect(screen.queryAllByRole('img')).toHaveLength(0)
})
test('drops both images on a decode failure', async () => {
  rig([compared()])
  fireEvent.click(await screen.findByText('Action history'))
  fireEvent.error(await screen.findByAltText('Before'))
  expect(screen.queryAllByRole('img')).toHaveLength(0)
  expect(screen.getByRole('status').textContent).toContain('Could not load')
})
