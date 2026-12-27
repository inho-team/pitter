import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { PeerPanel } from '../src/chrome/PeerPanel.js'

test('disconnect names the peer and sends only one confirmed request', async () => {
  const remove = vi.fn(async () => ({ peers: [], conflicts: [] }))
  const api = {
    status: async () => ({ peers: [{ id: 'p1', name: 'Studio' }], conflicts: [] }),
    group: vi.fn(),
    invite: vi.fn(),
    join: vi.fn(),
    remove,
  }
  render(<PeerPanel api={api} canInvite />)
  const button = await screen.findByRole('button', { name: 'Disconnect' })
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  fireEvent.click(button)
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Studio'))
  expect(remove).not.toHaveBeenCalled()
  fireEvent.click(button)
  fireEvent.click(button)
  expect(remove).toHaveBeenCalledExactlyOnceWith('p1')
  await waitFor(() => expect(screen.queryByText('Studio')).toBeNull())
  confirm.mockRestore()
})
