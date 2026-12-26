import type { ChannelAccess, ChannelRef, CliTask, CliTaskStart } from '@pitter/protocol'
import type { CliCaller } from '../callers/cli-caller.js'
import { LookupError } from '../shared/errors.js'
import type { SavedTask } from '../storage/records.js'

export function checkExternalAnswer(caller: CliCaller, task: SavedTask, view: () => CliTask) {
  if (!caller.external) return
  if (!task.external || task.updatedAt !== caller.questionVersion || task.state !== 'question' || view().now !== 'ok')
    throw new LookupError(400, 'The question is no longer open.')
}

export type BotPolicy = (owner: SavedTask['owner'], to: ChannelRef, agent: string) => ChannelAccess | undefined

export function taskPolicy(
  caller: CliCaller,
  q: CliTaskStart,
  place: { id: string; hostId: string },
  owner: SavedTask['owner'],
  bots?: BotPolicy,
) {
  if (caller.external) {
    if (place.hostId !== caller.hostId || place.id !== q.worktreeId || q.fresh)
      throw new LookupError(403, 'External workspace mismatch.')
    return { external: true, permissionMode: 'ask' as const }
  }
  const permissionMode = bots?.(owner, { hostId: place.hostId, worktreeId: place.id }, q.agent)
  return permissionMode ? { permissionMode } : {}
}
