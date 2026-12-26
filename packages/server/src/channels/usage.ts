import { randomUUID } from 'node:crypto'
import {
  ChannelError,
  channelAccess,
  type ChannelSession,
  type ChannelMessage,
  type ChannelRun,
  type ChannelRef,
  type ChannelSnapshot,
  type Member,
} from '@pitter/protocol'
import type { HostsService } from '../hosts/hosts-service.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import { chat } from './channel-chat.js'
import { explain } from '../hosts/engine-router.js'

export function withNotice(session: ChannelSession | undefined, text: string, consume = false) {
  const notice = session?.usageNotice
  if (consume && session) delete session.usageNotice
  return notice ? '[Pitter · ' + notice + ']\n' + text : text
}

export function botPick(router: HostsService['router'], host: string, m: Member) {
  try {
    return router?.pick(host, m.engine, m.model)
  } catch (e) {
    throw new ChannelError(e instanceof Error ? e.message : 'Check usage settings.')
  }
}

export async function botChat(
  router: HostsService['router'],
  m: Member,
  effort: string,
  prompt: string,
  signal: AbortSignal,
  annotate = true,
) {
  const route = router?.local(m)
  if (!route) return chat(m, effort, prompt, signal)
  const { choice, host, engine } = route
  const reply = await chat({ engine, ...(choice.model ? { model: choice.model } : {}) }, '', prompt, signal)
  router?.announce(host, choice)
  return annotate ? explain(reply, choice) : reply
}

export async function openBot(
  hosts: Pick<HostsService, 'router' | 'connection'>,
  deps: Pick<OrcaDeps, 'createEmptyAgentSession'>,
  m: Member,
  place: ChannelRef,
  home: boolean,
  msg: ChannelMessage,
  run: ChannelRun,
  profile?: ChannelSnapshot['profiles'][number],
) {
  const { hostId, worktreeId } = place
  const pick = botPick(hosts.router, hostId, m)
  if (pick?.agent === 'antigravity') throw new ChannelError('Select a supported bot engine.')
  const agent = pick?.agent ?? m.engine
  const model = pick ? pick.model : m.model
  const effort = pick ? undefined : profile?.effort || m.effort
  const session: ChannelSession = {
    hostId,
    worktreeId,
    ...(home ? { home } : {}),
    sessionId: 'pitter-' + randomUUID(),
    agent,
    memberId: m.id,
    threadId: msg.threadId,
    roomId: msg.roomId,
    ...(model ? { model } : {}),
    ...(effort ? { effort } : {}),
    ...(pick ? { usageNotice: pick.notice } : {}),
  }
  await deps.createEmptyAgentSession(hosts.connection(hostId), {
    sessionId: session.sessionId,
    agent,
    worktreeId,
    model,
    permissionMode: pick || (home && !run.ref) ? 'ask' : channelAccess(m.engine, profile?.access),
    effort,
  })
  hosts.router?.announce(hostId, pick)
  return session
}
