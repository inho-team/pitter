import { randomUUID } from 'node:crypto'
import type { ChannelRef } from '@pitter/protocol'
import type { HostsService } from '../hosts/hosts-service.js'
import type { Store } from '../storage/store.js'
import { sha256 } from '../projects/git-contents.js'
import { inheritWorktree } from './worktree-environment.js'

type Binding = { source: ChannelRef; requestId: string; worktreeId: string; branch: string }
const unavailable = () => new Error('Check the project folder and branch before starting this ticket again.')

export function ticketWorktrees(
  hosts: Pick<HostsService, 'localProjects'>,
  store: Pick<Store, 'getSetting' | 'setSetting'>,
) {
  const pending = new Set<string>()
  return async (id: string, source: ChannelRef): Promise<ChannelRef> => {
    if (pending.has(id)) throw unavailable()
    pending.add(id)
    try {
      const { hostId, worktreeId } = source
      const projects = hosts.localProjects(hostId)
      if (!projects || projects.isHidden(worktreeId)) throw unavailable()
      const key = 'ticket.worktree.' + id
      const saved = store.getSetting<Binding | null>(key, null)
      const from = await projects.checkout(worktreeId)
      if (saved) {
        if (saved.source.hostId !== hostId || saved.source.worktreeId !== worktreeId) throw unavailable()
        const tree = await projects.checkout(saved.worktreeId)
        if (
          tree.repoId !== from.repoId ||
          tree.created?.requestId !== saved.requestId ||
          tree.branch !== saved.branch ||
          tree.locked
        )
          throw unavailable()
        return { hostId, worktreeId: tree.id }
      }
      // Registered plain folders retain the existing exclusive queue.
      if (!from.head && !from.branch && from.isMain) return source
      const repo = await projects.repository(from.repoId)
      const baseBranch = from.isMain ? repo.worktreeBaseRef : from.branch
      if (!baseBranch || from.locked) throw unavailable()
      const requestId = randomUUID()
      const name = 'ticket-' + sha256(id).slice(0, 16)
      const made = await projects.create({ repoId: repo.id, name, baseBranch, requestId, setup: 'skip' }, (path) =>
        inheritWorktree(from.path, path),
      )
      if (made.baseChanged || made.branch !== name) throw unavailable()
      store.setSetting(key, { source, requestId, worktreeId: made.worktreeId, branch: name } satisfies Binding)
      return { hostId, worktreeId: made.worktreeId }
    } finally {
      pending.delete(id)
    }
  }
}
