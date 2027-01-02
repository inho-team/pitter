// @vitest-environment jsdom
import React from 'react'
import { expect, test, vi } from 'vitest'
import { render, click, content, findButton, router } from './native'
const credentials = { origin: 'https://example.invalid' }
const call = vi.fn()
vi.mock('../src/connection/api', () => ({ RequestFailed: Error, call: (...args) => call(...args) }))
vi.mock('../src/connection/provider', () => ({
  useConnection: () => ({ session: { kind: 'paired', credentials }, phase: { kind: 'connected' } }),
}))
test('only offers urgency for a direct request and renders the order the host returned', async () => {
  const { SlotCard } = await import('../src/ui/slot-card')
  const direct = { id: 'two', sessionId: 'second', direct: true, since: 0 }
  const bot = { id: 'one', sessionId: 'first', direct: false, since: 0 }
  const status = {
    limit: 1,
    running: [],
    waiting: [],
    review: [],
    external: [],
    pressure: 'normal',
    resources: {},
    queue: [bot, direct],
  }
  call
    .mockResolvedValueOnce(status)
    .mockRejectedValueOnce(Object.assign(new Error(), { code: 'locked' }))
    .mockResolvedValueOnce({ ...status, queue: [{ ...direct, urgent: true }, bot] })
  await render(<SlotCard />)
  expect(content().indexOf('first')).toBeLessThan(content().indexOf('second'))
  await click('slots.mark')
  expect(router.push).toHaveBeenCalledWith('/admin')
  expect(content().indexOf('first')).toBeLessThan(content().indexOf('second'))
  await click('slots.mark')
  expect(call).toHaveBeenLastCalledWith(expect.anything(), credentials, '/api/v1/ai-slots', {
    method: 'POST',
    body: { op: 'urgent', id: 'two' },
  })
  expect(content().indexOf('second')).toBeLessThan(content().indexOf('first'))
  expect(findButton('slots.mark')).toBeFalsy()
})
