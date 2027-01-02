import {
  ASSISTANT_ID,
  channelRoom,
  memberOf,
  type ChannelMessage,
  type ChannelSnapshot,
  type Member,
} from '@pitter/protocol'

type Sources = { members: Member[]; rooms: { data: ChannelSnapshot } }
type Source = {
  hostId?: string | undefined
  sessionId?: string | undefined
  assistant?: boolean
  runId?: string | undefined
  channelRunId?: string | undefined
}

export function messageProfiles(
  { members, rooms }: Sources,
  { roomId, author }: Pick<ChannelMessage, 'roomId' | 'author'>,
) {
  const room = channelRoom(rooms.data, roomId, members)
  const first = members.find((m) => m.id === (author ?? room?.leadId))
  // Never present another participant as the sender of a historical reply.
  if (author && !first) return []
  const profiles: Member[] = first ? [first] : []
  for (const { memberId } of room?.participants ?? []) {
    if (memberId === first?.id) continue
    const member = members.find((m) => m.id === memberId)
    if (member) profiles.push(member)
    if (profiles.length === 2) break
  }
  return profiles
}

export function activityProfiles(model: Sources, source: Source) {
  const { members, rooms } = model
  const { data } = rooms
  const { hostId, sessionId, runId, channelRunId } = source
  if (source.assistant) return members.filter((m) => m.id === ASSISTANT_ID)
  if (hostId && sessionId) {
    const session = data.sessions.find((s) => s.hostId === hostId && s.sessionId === sessionId)
    if (session) return messageProfiles(model, { roomId: session.roomId, author: session.memberId })
  }
  if (channelRunId || runId) {
    const run = data.runs.find((r) => (channelRunId ? r.id === channelRunId : r.flow?.runId === runId))
    const message = run && data.messages.find((m) => m.id === run.messageId)
    if (run && message) return messageProfiles(model, { roomId: message.roomId, author: run.memberId })
  }
  const member = memberOf(members, { hostId, sessionId })
  return member ? [member] : []
}
