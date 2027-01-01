import { ClientMessage, phoneExecution } from '@pitter/protocol'
import { ExecutionLocked } from './http.js'

export type CheckFrame = (token?: string) => boolean

/** Remove transport credentials before strict validation and before forwarding to a daemon. */
export function phoneFrame(raw: unknown) {
  const data = JSON.parse(String(raw)) as Record<string, unknown>
  const token = typeof data?.unlockToken === 'string' ? data.unlockToken : undefined
  if (data && typeof data === 'object') delete data.unlockToken
  return { data, token }
}

export function clientFrame(raw: unknown, check: CheckFrame) {
  const { data, token } = phoneFrame(raw)
  const parsed = ClientMessage.safeParse(data)
  if (!parsed.success) throw new Error(parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; '))
  const message = parsed.data
  if (token && (message.type === 'terminal.input' || message.type === 'agent.approve')) message.unlockToken = token
  const allowed = phoneExecution(message) ? () => check(token) : () => true
  function guard() {
    if (!allowed()) throw new ExecutionLocked()
  }
  return { message, guard }
}
