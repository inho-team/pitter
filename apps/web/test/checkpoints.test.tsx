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
  fireEvent.click(screen.getByText('Go back to before this turn'))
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

test('a folder that keeps no checkpoints disables the button and says why without opening a dialog', async () => {
  const { client } = fakeClient()
  client.git.checkpoints = async () => ({ entries: [], files: [], commits: 0, token: '', error: 'unsupported' })
  const button = (id: string) => (
    <CheckpointButton
      client={client}
      at={{ hostId: 'host', worktreeId: 'plain' }}
      phone={false}
      turn={{ sessionId: 'chat', turnId: id }}
    />
  )
  const first = render(<I18nProvider lang="en">{button('one')}</I18nProvider>)
  fireEvent.click(screen.getByText('Go back to before this turn'))
  const reason = (await screen.findByRole('status')).textContent
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByRole<HTMLButtonElement>('button').disabled).toBe(true)
  first.unmount()
  render(<I18nProvider lang="en">{button('two')}</I18nProvider>)
  expect(screen.getByRole<HTMLButtonElement>('button').disabled).toBe(true)
  expect(screen.getByRole('button').title).toBe(reason)
})

test('a dialog opened from a chat row is drawn at the app root', async () => {
  const { client } = fakeClient()
  client.git.checkpoints = async () => ({ entries: [], files: [], commits: 0, token: '' })
  const { container } = render(
    <div className="kr ch-mode">
      <div data-row>
        <I18nProvider lang="en">
          <CheckpointButton client={client} at={{ hostId: 'host', worktreeId: 'tree' }} phone={false} />
        </I18nProvider>
      </div>
    </div>,
  )
  fireEvent.click(screen.getByText('Checkpoints'))
  const dialog = await screen.findByRole('dialog')
  expect(container.querySelector('.ch-mode')!.contains(dialog)).toBe(true)
  expect(dialog.closest('[data-row]')).toBeNull()
})
