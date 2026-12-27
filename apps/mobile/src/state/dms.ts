import {
  isPending,
  sameResource,
  mainSession,
  memberSession,
  statusOf,
  type AgentSummary,
  type ChannelMessage,
  type ChannelRun,
  type ChannelSnapshot,
  type Member,
} from '@pitter/protocol'
import { places } from './delegate'
import type { Lists } from './lists'
import { plainText } from './markdown'
import { mostUrgent, needsFirst, type BotRow, type BotSection, type SessionRef, type SpaceRef } from './views'

// Bot과의 개인 대화(DM). 서버의 채널과 같은 곳에 `dm:<Bot id>` 방으로 쌓여 컴퓨터와 폰이 같은 기록을 본다.

const PREFIX = 'dm:'
export const dmRoom = (memberId: string) => PREFIX + memberId
export const isDm = (roomId: string) => roomId.startsWith(PREFIX)

const same = (a: SessionRef, b: SessionRef) => a.hostId === b.hostId && a.sessionId === b.sessionId

export type DmState = {
  last?: ChannelMessage
  /** 답이나 고르기를 기다리는 일. */
  waiting?: ChannelRun
  /** 기다리는 일이 도는 세션. 업무 절차를 고르는 중이면 없다. */
  session?: SessionRef
  working: boolean
}

export function dmState(s: ChannelSnapshot, memberId: string): DmState {
  const messages = s.messages.filter((m) => m.roomId === dmRoom(memberId))
  const ids = new Set(messages.map((m) => m.id))
  const pending = s.runs.filter((r) => isPending(r) && ids.has(r.messageId))
  const waiting = pending.find((r) => r.state === 'waiting')
  const last = messages.at(-1)
  const at = waiting?.sessionId && s.sessions.find((x) => x.sessionId === waiting.sessionId)
  return {
    ...(last ? { last } : {}),
    ...(waiting ? { waiting } : {}),
    ...(at ? { session: { hostId: at.hostId, sessionId: at.sessionId } } : {}),
    working: pending.some((r) => r.state !== 'waiting'),
  }
}

/** DM을 여는 줄. 마지막 말과 상태를 DM에 맞춘다. 다른 대화가 답을 기다리면 그 줄을 그대로 둔다. */
export function withDm(row: BotRow, s: ChannelSnapshot): BotRow {
  if (!row.memberId || row.status === 'need') return row
  const dm = dmState(s, row.memberId)
  const { key, memberId, name, iconId, color, lead, role } = row
  return {
    key,
    memberId,
    name,
    lead,
    ...(iconId === undefined ? {} : { iconId }),
    ...(color ? { color } : {}),
    ...(role ? { role } : {}),
    status: dm.waiting ? 'need' : (mostUrgent([row.status, ...(dm.working ? (['work'] as const) : [])]) ?? row.status),
    ...(dm.last ? { text: plainText(dm.last.text), at: dm.last.at } : {}),
    ...(dm.session ? { session: dm.session } : {}),
  }
}

/** DM 목록. DM의 스레드가 연 세션은 Bot의 줄이 대신하므로 따로 보이지 않는다. 답을 기다리는데 대신할 줄이 없으면 남긴다. */
export function dmSections(sections: BotSection[], s: ChannelSnapshot): BotSection[] {
  const need = (r: BotRow) => r.status === 'need'
  const rows = sections.map((x) => ({ ...x, rows: x.kind === 'loose' ? x.rows : x.rows.map((r) => withDm(r, s)) }))
  const shown = rows.filter((x) => x.kind !== 'loose').flatMap((x) => x.rows)
  const threads = s.sessions.filter((x) => isDm(x.roomId) && shown.some((r) => dmRoom(r.memberId ?? '') === x.roomId))
  const covered = (r: BotRow) =>
    !!r.session &&
    threads.some((x) => same(x, r.session!)) &&
    (!need(r) || shown.some((b) => b.session && same(b.session, r.session!)))
  return needsFirst(
    rows
      .map((x) => ({ ...x, rows: needsFirst(x.kind === 'loose' ? x.rows.filter((r) => !covered(r)) : x.rows, need) }))
      .filter((x) => x.kind !== 'loose' || x.rows.length > 0),
    (x) => x.rows.some(need),
  )
}

/** 업무 절차를 골라야 하는 DM. 세션이 없어 대화 목록에는 나오지 않는다. */
export const dmChoices = (s: ChannelSnapshot, members: Member[]): Member[] =>
  members.filter((m) => dmState(s, m.id).waiting?.choices)

/** Replies keep their original location. A new DM never inherits a previous conversation. */
export function dmPlace(l: Lists, s: ChannelSnapshot, memberId: string, thread?: string): SpaceRef | undefined {
  let ref: SpaceRef | undefined
  if (thread) {
    ref = threadPlace(s, thread)
  } else {
    for (const team of l.teams?.teams ?? []) {
      if (!team.memberIds.includes(memberId) || !team.defaultSpace) continue
      if (ref && !sameResource(ref, team.defaultSpace)) return
      ref = team.defaultSpace
    }
  }
  const target = ref
  return target && places(l).some((p) => sameResource(p, target)) ? target : undefined
}

/** 이 스레드가 일하는 곳. 처음 정한 곳에서 바뀌지 않는다. */
export const threadPlace = (s: ChannelSnapshot, thread: string): SpaceRef | undefined =>
  s.runs.find((r) => r.messageId === thread)?.ref ?? undefined

/** DM 밖에서 이어 가는 Bot의 대화. 답을 기다리는 것, 메인 대화, 맡은 일의 차례로 하나를 고른다. */
export function besideDm(l: Lists, m: Member): { session: AgentSummary; kind: 'need' | 'main' | 'work' } | undefined {
  const session = memberSession(m, l.sessions)
  if (!session) return undefined
  const kind = statusOf(session) === 'need' ? 'need' : session === mainSession(m, l.sessions) ? 'main' : 'work'
  return { session, kind }
}
