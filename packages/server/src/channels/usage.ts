import { randomUUID } from 'node:crypto'
import {
  ChannelError,
  isRetiredAgent,
  sameResource,
  type ChannelSession,
  type ChannelRun,
  type ChannelMessage,
  type ChannelRef,
  type ChannelSnapshot,
  type Member,
} from '@pitter/protocol'
import type { HostsService } from '../hosts/hosts-service.js'
import type { Options } from './channel-context.js'
import { channelWork } from './channel-work.js'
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
  const send = (target: Pick<Member, 'engine' | 'model'>, level: string) => {
    const run = () => chat(target, level, prompt, signal)
    return router?.ledger ? router.ledger.run({ bot: m, inputBytes: Buffer.byteLength(prompt) }, run) : run()
  }
  const route = router?.local(m)
  if (!route) return send(m, effort)
  const { choice, host, engine } = route
  const reply = await send({ engine, ...(choice.model ? { model: choice.model } : {}) }, '')
  router?.announce(host, choice)
  return annotate ? explain(reply, choice) : reply
}

export async function openBot(
  { hosts }: Options,
  m: Member,
  place: ChannelRef,
  home: boolean,
  msg: ChannelMessage,
  profile?: ChannelSnapshot['profiles'][number],
) {
  const { hostId, worktreeId } = place
  const pick = botPick(hosts.router, hostId, m)
  const agent = pick?.agent ?? m.engine
  const model = pick ? pick.model : m.model
  const effort = pick || agent === 'antigravity' ? undefined : profile?.effort || m.effort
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
  const work = channelWork({ hosts }, hostId)
  await work.createEmptyAgentSession({
    sessionId: session.sessionId,
    agent,
    worktreeId,
    model,
    permissionMode: 'ask',
    effort,
  })
  hosts.router?.announce(hostId, pick)
  return session
}

export function matchingSession(
  snapshot: ChannelSnapshot,
  msg: ChannelMessage,
  m: Member,
  place: ChannelRef,
  home: boolean,
  run: ChannelRun,
) {
  return snapshot.sessions.findLast(
    (b) =>
      !isRetiredAgent(b.agent) &&
      !b.workflowRun &&
      !!b.home === home &&
      b.roomId === msg.roomId &&
      b.memberId === m.id &&
      sameResource(b, place) &&
      canContinue(snapshot, b, msg, run),
  )
}

// Never move a pending worker report to another thread, or resume an uncertain turn.
function canContinue(snapshot: ChannelSnapshot, session: ChannelSession, msg: ChannelMessage, run: ChannelRun) {
  const last = snapshot.runs.findLast((r) => r.sessionId === session.sessionId)
  if (!last) return session.threadId === msg.threadId
  if (last.ref && run.ref ? !sameResource(last.ref, run.ref) : last.ref !== run.ref) return false
  if (
    session.threadId !== msg.threadId &&
    snapshot.runs.some((r) => r.ticketId && (r.messageId === session.threadId || r.messageId === msg.threadId))
  )
    return false
  const sameThread = snapshot.messages.find((m) => m.id === last.messageId)?.threadId === msg.threadId
  if (!sameThread && (session.heard?.length || last.workers?.length)) return false
  if (last.state === 'done') return true
  return (last.state === 'running' || last.state === 'waiting') && last.phase === 'worker' && sameThread
}
