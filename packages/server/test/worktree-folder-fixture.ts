import { onTestFinished, vi } from 'vitest'
import { LocalProjects } from '../src/projects/local-projects.js'

// These queue tests intentionally share a plain folder between the channel and the ticket.
export function usePlainTicketFolder() {
  const checkout = LocalProjects.prototype.checkout
  const spy = vi.spyOn(LocalProjects.prototype, 'checkout').mockImplementation(async function (
    this: LocalProjects,
    id,
  ) {
    if (id !== 'wt-1') return checkout.call(this, id)
    const path = await this.root(id)
    return { id, repoId: 'r1', path, displayName: id, isMain: true, locked: false, branch: '', head: '' }
  })
  onTestFinished(() => {
    spy.mockRestore()
  })
}
