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
    expiresAt: new Date(new Date().getFullYear(), 0, 3, 15, 4, 58).getTime(),
  }
  const send = vi.fn().mockResolvedValue(Response.json({ ...r, digest: 'after', token: 'once' }))
  vi.stubGlobal('fetch', send)
  render(<ApprovalInbox store={store} />)
  act(() => f.emit({ v: 1, type: 'approvals.changed', requests: [r] }))
  expect(screen.getByText('You can approve until Jan 3, 3:04 PM.')).toBeTruthy()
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

vi.mock('../src/api/client/proof.js', () => ({ deviceFetch: (...args: Parameters<typeof fetch>) => fetch(...args) }))

test('private changes require a matching preview before approval', async () => {
  const f = fakeClient()
  const store = createPitterStore(f.client)
  store.start()
  const r: ApprovalRequest = {
    id: 'private',
    digest: 'before',
    state: 'pending',
    risk: 'irreversible',
    quick: false,
    summary: 'Change bot settings',
    target: '',
    impact: '',
    expiresAt: Date.now() + 60000,
  }
  const send = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ ...r, digest: 'stale', impact: 'Old proposal' }))
    .mockResolvedValueOnce(Response.json({ ...r, target: 'Writer', impact: 'Current · Brief\nProposed · Detailed' }))
  vi.stubGlobal('fetch', send)
  render(<ApprovalInbox store={store} />)
  act(() => f.emit({ v: 1, type: 'approvals.changed', requests: [r] }))
  const retry = await screen.findByText('Try again')
  expect(screen.queryByText('Old proposal')).toBeNull()
  expect(screen.getByText('Approve once').hasAttribute('disabled')).toBe(true)
  fireEvent.click(retry)
  expect(await screen.findByText('Writer')).toBeTruthy()
  expect(screen.getByText('Approve once').hasAttribute('disabled')).toBe(false)
})
