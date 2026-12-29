import type { Chat, Pending } from './computer-types.js'
import type { At } from '../callers/cli-caller.js'
import type { Grant } from './computer-approval.js'
import type { ComputerAppRef } from '@pitter/protocol'
import { same } from './computer-target.js'
import { LookupError } from '../shared/errors.js'
const refuse = (message: string) => new LookupError(403, message)
const chatKey = (c: Chat) => `${c.hostId}\0${c.sessionId}`
/** Reserve both the root chat and the target app while approval is pending. */
export function free(
  grants: Map<string, Grant>,
  asks: Map<string, Pending>,
  key: string,
  chat: Chat,
  at: At,
  app: ComputerAppRef,
): void {
  const other = (k: string, owner: Chat) => k !== key && chatKey(owner) === chatKey(chat)
  if (
    [...grants.values()].some((g) => other(g.key, g.chat)) ||
    [...asks.values()].some((p) => other(p.key, p.ask.session))
  )
    throw refuse('This chat already uses or requested another app. Stop app control in this chat first.')
  const taken = (k: string, x: { hostId: string; app: ComputerAppRef }) =>
    k !== key && x.hostId === at.hostId && same(x.app.id, app.id)
  if (
    [...grants.values()].some((g) => taken(g.key, { hostId: g.at.hostId, app: g.app })) ||
    [...asks.values()].some((p) => taken(p.key, p.ask))
  )
    throw refuse(`Another chat is using ${app.name} on ${at.host}, or asked for it first.`)
}
