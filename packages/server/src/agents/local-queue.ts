import { randomUUID } from 'node:crypto'
import type { AgentQueue, QueueAction } from '@pitter/protocol'

type Message = { id: string; version: string; text: string; prompt: string; automation?: string }
export type LocalQueue = { messages: Message[]; paused: boolean }
type Edit = Exclude<QueueAction, { op: 'send' | 'resume' }>
const changed = 'This request has already ended or changed.'

export function publicQueue(queue?: LocalQueue): AgentQueue {
  return {
    movable: true,
    paused: !!queue?.paused,
    messages: (queue?.messages ?? []).map(({ id, text, version }) => ({
      id,
      text,
      version,
      editable: true,
      held: false,
      state: 'waiting',
    })),
  }
}

function bounded(messages: Message[], paused = false): LocalQueue {
  if (messages.length > 32 || Buffer.byteLength(JSON.stringify(messages)) > 512 * 1024)
    throw new Error('The queue is full. Remove a message or wait for one to be sent.')
  return { messages, paused: paused && messages.length > 0 }
}

function message(text: string, decorate: (text: string) => string, id: string = randomUUID()): Message {
  if (!text.trim()) throw new Error('Enter a message before saving.')
  return { id, text, version: randomUUID(), prompt: decorate(text) }
}

export function enqueue(
  queue: LocalQueue | undefined,
  text: string,
  decorate: (text: string) => string,
  automation?: string,
) {
  return bounded([...(queue?.messages ?? []), { ...message(text, decorate), automation }], queue?.paused)
}

export function editQueue(queue: LocalQueue | undefined, action: Edit, decorate: (text: string) => string) {
  const messages = queue?.messages.slice() ?? []
  const index = messages.findIndex((m) => m.id === action.messageId)
  if (index < 0) throw new Error(changed)
  const current = messages.splice(index, 1)[0]!
  if (action.op === 'edit') {
    if (action.version !== current.version) throw new Error(changed)
    messages.splice(index, 0, message(action.text, decorate, current.id))
  } else if (action.op === 'move') {
    const anchor = messages.findIndex((m) => m.id === action.anchorId)
    if (anchor < 0) throw new Error(changed)
    messages.splice(anchor + (action.side === 'after' ? 1 : 0), 0, current)
  }
  return bounded(messages, queue?.paused)
}
