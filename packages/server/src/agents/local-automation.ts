import { createHash, randomUUID } from 'node:crypto'
import type { ClientMessage } from '@pitter/protocol'
import type {
  AutomationChat,
  AutomationMessage,
  AutomationWait,
  AutomationResult,
} from '../hosts/local-session-port.js'
import type { LocalHistory, Session, Receipt } from './local-session-history.js'
const hash = (values: unknown[]) => createHash('sha256').update(JSON.stringify(values)).digest('hex')
const changed = 'This request has already ended or changed.'
type Request = Omit<Receipt, 'sessionId' | 'outcome'>
export function request(m: Extract<ClientMessage, { type: 'agent.create' | 'agent.send' }>): Request | undefined {
  if (!m.reqId) return
  const create = m.type === 'agent.create'
  const key = 'local-chat.request.' + hash([m.hostId, m.type, create ? null : m.sessionId, m.reqId])
  const choices = create ? [m.agent, m.worktreeId, m.model, m.effort, m.memberId] : []
  if (create && m.handoff) choices.push(JSON.stringify(m.handoff))
  return { key, digest: hash([m.text, m.files ?? [], ...choices]) }
}

export function automationChat(m: AutomationChat, cwd: string, existing?: Session): Session {
  const { hostId, sessionId, worktreeId, agent, model, effort } = m
  // A dot introduces a history subkey, such as the queue or an item.
  if (!sessionId.trim() || sessionId.includes('.')) throw new Error(changed)
  if (existing) {
    const old = existing.summary
    if (
      existing.phase === 'uncertain' ||
      existing.cwd !== cwd ||
      old.agent !== agent ||
      old.worktreeId !== worktreeId ||
      old.model !== model ||
      old.effort !== effort
    )
      throw new Error(changed)
    return existing
  }
  const updatedAt = Date.now()
  return {
    summary: { hostId, sessionId, worktreeId, agent, model, effort, title: agent, status: 'idle', updatedAt },
    cwd,
    phase: 'idle',
    userId: randomUUID(),
    startedAt: updatedAt,
    count: 0,
    lastEvent: 0,
  }
}
const automationKey = ({ hostId, requestId }: Pick<AutomationMessage, 'hostId' | 'requestId'>) =>
  'local-chat.automation.' + hash([hostId, requestId])
export function automationRequest(m: AutomationMessage): Request {
  if (!m.requestId.trim() || !m.text.trim() || m.text.length > 256 * 1024) throw new Error(changed)
  return { key: automationKey(m), digest: hash([m.sessionId, m.text]), admission: 'submitted' }
}

function read(history: LocalHistory, key: string): AutomationResult {
  const receipt = history.receipt(key)
  if (!receipt?.admission) throw new Error(changed)
  const { sessionId, outcome } = receipt
  if (outcome) return { sessionId, ...outcome }
  const session = history.sessions.get(sessionId)
  if (session?.queue?.messages.some((m) => m.automation === key)) return { sessionId, status: 'queued' }
  if (session?.automation === key && session.awaitingSlot) return { sessionId, status: 'queued' }
  if (session?.automation !== key) return { sessionId, status: 'uncertain' }
  return {
    sessionId,
    status: 'turn_running',
    turnId: session.turnId,
    ...(session.summary.status === 'attention' ? { blockedOn: 'permission' } : {}),
  }
}

export async function waitForAutomation(history: LocalHistory, m: AutomationWait): Promise<AutomationResult> {
  const key = automationKey(m)
  const current = read(history, key)
  if ((current.status !== 'queued' && current.status !== 'turn_running') || !(m.timeoutMs > 0)) return current
  await history.waitForOutcome(key, Math.min(m.timeoutMs, 2147483647))
  return read(history, key)
}

export function automationInput({ hostId, sessionId, text }: AutomationMessage, guard?: () => void, approved = false) {
  const send = {
    v: 1,
    type: 'agent.send',
    hostId,
    sessionId,
    text,
    ...(guard || approved ? { immediate: true as const } : {}),
  } as const
  const prepare = guard
    ? () => {
        guard()
        return text
      }
    : undefined
  return { send, prepare }
}
