import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import type { CheckpointRequest, CheckpointResult } from '@pitter/protocol'
import { CheckpointButton } from '../src/git/CheckpointButton.js'
import { I18nProvider } from '../src/i18n/index.js'
import { fakeClient } from './fake-client.js'

test('turn restore previews the correct message, requires confirmation and never retries a stale token', async () => {
  const { client } = fakeClient()
  const calls: CheckpointRequest[] = []
  client.git.checkpoints = async (_host, request): Promise<CheckpointResult> => {
    calls.push(request)
    const result = { entries: [], files: [], commits: 1, token: 'reviewed' }
    return request.action === 'preview'
      ? {
          ...result,
          selected: 'saved',
          checkpointDrift: new Date(new Date().getFullYear(), 0, 3, 15, 4, 59).getTime(),
          files: [{ kind: 'modified', path: 'file.txt', added: 1, removed: 2, committed: true }],
        }
      : { ...result, error: 'changed' }
  }
  const refresh = vi.fn()
  render(
    <I18nProvider lang="en">
      <CheckpointButton
        client={client}
        at={{ hostId: 'host', worktreeId: 'tree' }}
        phone={false}
        turn={{ sessionId: 'chat', turnId: 'turn' }}
        refresh={refresh}
      />
    </I18nProvider>,
  )
  fireEvent.click(screen.getByText('Before this turn…'))
  await screen.findByText('file.txt')
  expect(calls).toEqual([{ action: 'preview', worktree: 'tree', sessionId: 'chat', turnId: 'turn' }])
  expect(screen.getByText('Restore conversation and files').closest('button')?.disabled).toBe(true)
  expect(screen.getByText(/The next message/).textContent).toContain('Jan 3, 3:04 PM')
  fireEvent.click(screen.getByText('Restore files'))
  expect((await screen.findByRole('alert')).textContent).toContain('Preview again')
  expect(screen.queryByText('Restore files')).toBeNull()
  expect(calls).toHaveLength(2)
  expect(calls[1]).toEqual({ action: 'restore', mode: 'files', worktree: 'tree', id: 'saved', token: 'reviewed' })
  expect(refresh).toHaveBeenCalledTimes(1)
})

test('a successful restore offers a separate preview for undo', async () => {
  const { client } = fakeClient()
  const calls: CheckpointRequest[] = []
  client.git.checkpoints = async (_host, request): Promise<CheckpointResult> => {
    calls.push(request)
    const result = { entries: [], files: [], commits: 0, token: 'reviewed' }
    if (request.action === 'preview')
      return {
        ...result,
        selected: request.id!,
        files: [{ kind: 'deleted', path: 'file.txt', added: 0, removed: 1, committed: false }],
      }
    const undo = request.action === 'restore'
    return {
      ...result,
      entries: [{ id: undo ? 'previous' : 'snapshot', at: 1, baseOid: 'oid', label: undo ? 'undo' : 'manual' }],
    }
  }
  render(
    <I18nProvider lang="en">
      <CheckpointButton client={client} at={{ hostId: 'host', worktreeId: 'tree' }} phone={false} />
    </I18nProvider>,
  )
  fireEvent.click(screen.getByText('Checkpoints'))
  fireEvent.click(await screen.findByText(/^Manual ·/))
  fireEvent.click(await screen.findByText('Restore files'))
  fireEvent.click(await screen.findByText(/^Undo restore ·/))
  await screen.findByText('Restore files')
  expect(calls.map((q) => [q.action, q.id])).toEqual([
    ['list', undefined],
    ['preview', 'snapshot'],
    ['restore', 'snapshot'],
    ['preview', 'previous'],
  ])
})
