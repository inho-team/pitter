import type { ApprovalRequest } from '@pitter/protocol'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, test, vi, afterEach } from 'vitest'
import { ApprovalInbox } from '../src/agent/ApprovalInbox.js'
import { createPitterStore } from '../src/api/store.js'
import { fakeClient } from './fake-client.js'

afterEach(() => vi.unstubAllGlobals())

test('review shows the destination and impact before a decision and follows stale state from another screen', async () => {
  const f = fakeClient()
  const store = createPitterStore(f.client)
  store.start()
  const r: ApprovalRequest = {
    id: 'r',
    digest: 'before',
    state: 'pending',
    risk: 'external',
    quick: false,
    summary: 'Submit',
    target: 'example.invalid',
    impact: 'Only this draft',
    expiresAt: Date.now() + 60000,
  }
  const send = vi.fn().mockResolvedValue(Response.json({ ...r, digest: 'after', token: 'once' }))
  vi.stubGlobal('fetch', send)
  render(<ApprovalInbox store={store} />)
  act(() => f.emit({ v: 1, type: 'approvals.changed', requests: [r] }))
  expect(screen.getByText(r.target)).toBeTruthy()
  expect(screen.getByText(r.impact)).toBeTruthy()
  expect(send).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Approve once'))
  await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy())
  expect(send).toHaveBeenCalledTimes(1)
  act(() => f.emit({ v: 1, type: 'approvals.changed', requests: [{ ...r, state: 'stale' }] }))
  expect(screen.queryByText('Approve once')).toBeNull()
  expect(screen.getByRole('status').textContent).toContain('Target changed')
})
