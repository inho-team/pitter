import type { Address, Mailbox, Message } from '../storage/bot-messages.js'

type Decision = 'ready' | 'busy' | 'closed' | 'revoked' | 'moved'
type Delivery = 'stored' | 'delivered' | 'offline' | 'unknown' | 'rejected'
type Probe = { id: string; recipient: Address; thread: string }
export type RecoveryPort = {
  /** Check current authority and availability without waiting for a slot. */
  admit(message: Message): Decision
  /** Submit using the original ID. Resolve when queued, never wait for the turn. */
  send(message: Message): Promise<Delivery>
  /** A passive lookup. No body and no permission to execute the original command. */
  status(probe: Probe): Promise<void>
}

/** No timer or slot is held between sweeps. Two processes can safely discover the same queue head. */
export async function recoverMessages(box: Mailbox, port: RecoveryPort) {
  for (const id of box.ready()) {
    const m = box.take(id, port.admit.bind(port))
    if (!m) continue
    const { recipient, thread } = m
    if (m.phase !== 'accepted' && m.phase !== 'stored') {
      await port.status({ id, recipient, thread }).catch(() => box.statusError(id, m.checks))
      continue
    }
    const outcome = await port.send(m).catch(() => 'unknown' as const)
    if (outcome === 'stored' || outcome === 'delivered') box.receipt(id, recipient, outcome)
    else box.deliveryError(id, m.attempts, outcome)
  }
}
