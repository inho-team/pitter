import { emptyChannels, type ChannelSnapshot, type ChannelMessage, type Room } from '@pitter/protocol'
import type { DatabaseSync } from 'node:sqlite'
import * as z from 'zod'

export const channelKey = 'pitter.channels.v1'
const ref = z.string().min(1).max(256)
export const channelSchemas = {
  rooms: z.strictObject({
    name: z
      .string()
      .min(1)
      .max(64)
      .regex(/^[^#@\r\n]+$/),
    roster: z
      .strictObject({
        leadId: ref,
        teamIds: z.array(ref).max(32).optional(),
        botIds: z.array(ref).max(32).optional(),
        members: z.array(ref).min(1).max(32),
      })
      .refine((v) => v.members.includes(v.leadId) && new Set(v.members).size === v.members.length),
  }),
  messages: z.strictObject({
    roomId: ref,
    threadId: ref,
    author: ref.nullable(),
    name: z.string().max(512),
    text: z.string().max(1_000_000),
    at: z.int().nonnegative(),
    targets: z.array(ref).max(128),
    unassigned: z.array(ref).max(128).optional(),
  }),
}

export function channelState(db: DatabaseSync): ChannelSnapshot {
  const row = db.prepare('SELECT value FROM settings WHERE key=?').get(channelKey)
  return row ? { ...JSON.parse(String(row.value)), messages: [] } : emptyChannels()
}

export function channelsAt(db: DatabaseSync) {
  const state = channelState(db)
  // Unsynced histories keep insertion order. Peers need the same tie-breaker regardless of arrival order.
  const order = db.prepare('SELECT 1 FROM replica_identity').get() ? 'at,id' : 'rowid'
  for (const row of db.prepare(`SELECT value FROM channel_messages ORDER BY ${order}`).iterate())
    state.messages.push(JSON.parse(String(row.value)))
  return state
}

export function channelContext(db: DatabaseSync, msg: ChannelMessage) {
  const synced = !!db.prepare('SELECT 1 FROM replica_identity').get()
  const query = synced
    ? 'AND (at,id)<(?,?) ORDER BY at DESC,id DESC'
    : 'AND rowid<(SELECT rowid FROM channel_messages WHERE id=?) ORDER BY rowid DESC'
  return db
    .prepare(`SELECT value FROM channel_messages WHERE room_id=? AND thread_id=? ${query} LIMIT 10`)
    .all(msg.roomId, msg.threadId, ...(synced ? [msg.at, msg.id] : [msg.id]))
    .reverse()
    .map((row) => JSON.parse(String(row.value)) as ChannelMessage)
}

export function changes(
  next: ChannelSnapshot,
  put: (kind: 'rooms' | 'messages', id: string, value: Record<string, unknown>) => void,
) {
  for (const { id, name, leadId, teamIds, botIds, participants } of next.rooms) {
    put('rooms', id, {
      name,
      roster: {
        leadId,
        ...(teamIds ? { teamIds } : {}),
        ...(botIds ? { botIds } : {}),
        members: participants.map((p) => p.memberId),
      },
    })
  }
  for (const m of next.messages) put('messages', m.id, m)
}

export function receiveChannel(
  s: ChannelSnapshot,
  kind: 'rooms' | 'messages',
  id: string,
  fields: Record<string, unknown>,
) {
  if (kind === 'rooms') {
    const { name, roster } = channelSchemas.rooms.parse(fields)
    const old = s.rooms.find((r) => r.id === id)
    const { members, ...shared } = roster
    const room: Room = {
      id,
      name,
      ...shared,
      participants: members.map((memberId) => ({
        memberId,
        ref: old?.participants.find((p) => p.memberId === memberId)?.ref ?? null,
      })),
    }
    if (old) Object.assign(old, room)
    else s.rooms.push(room)
  } else {
    const i = s.messages.findIndex((m) => m.id === id)
    const message = { id, ...channelSchemas.messages.parse(fields) } as ChannelMessage
    if (i < 0) s.messages.push(message)
    else s.messages[i] = message
  }
  s.revision++
}
export function persistChannels(db: DatabaseSync, s: ChannelSnapshot) {
  const { messages, ...state } = s
  const upsert = db.prepare(`INSERT INTO channel_messages(id,value) VALUES(?,?)
    ON CONFLICT(id) DO UPDATE SET value=excluded.value WHERE value<>excluded.value`)
  for (const message of messages) upsert.run(message.id, JSON.stringify(message))
  db.prepare('INSERT OR REPLACE INTO settings(key,value) VALUES(?,?)').run(channelKey, JSON.stringify(state))
}
