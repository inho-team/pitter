import { address, type Address, type Message, type Scope } from '../storage/bot-messages.js'
import type { Batch, BotInbox, Outcome } from '../storage/bot-inbox.js'

export type BatchPort = {
  /** Non-blocking. A refused hook or a busy session leaves the original tickets in place. */
  tryAcquire(recipient: Address): { release(): void } | undefined
  allowed: Scope
  fits(messages: Message[]): boolean
  run(batch: Batch, report: (id: string, outcome: Outcome) => void): Promise<void>
}

type History = { state: 'running' | 'unavailable' } | { state: 'ended'; outcomes: ReadonlyMap<string, Outcome> }

/** A restart alone cannot distinguish a dead worker from a live worker on a different connection. */
export async function reconcileBatches(box: BotInbox, history: (batch: string) => Promise<History>) {
  for (const { id, ids } of box.active()) {
    const entry = await history(id)
    if (entry.state !== 'ended') continue
    for (const messageId of ids) {
      const outcome = entry.outcomes.get(messageId)
      if (outcome) box.report(messageId, id, outcome.phase, outcome.result)
    }
    box.closeBatch(id)
  }
}

type Control = { action: 'cancel'; id: string } | { action: 'release'; batch: string }

/** The slot owner must match both the authenticated recipient and the still-current batch. */
export function controlBatch(
  box: BotInbox,
  actor: Address,
  command: Control,
  allowed: Scope,
  release: (recipient: Address, batch: string) => boolean,
) {
  if (command.action === 'cancel') {
    const owns: Scope = (m) => address(m.sender) === address(actor) && allowed(m)
    if (!box.inspect(command.id, owns)?.message.inbox) return false
    return !!box.cancel(command.id, owns)
  }
  if (command.action !== 'release') return false
  const active = box.active().find((item) => item.id === command.batch)
  const owns: Scope = (m) => address(m.recipient) === address(actor) && allowed(m)
  if (!active || !active.ids.every((id) => box.inspect(id, owns))) return false
  return release(actor, command.batch)
}

/** Dispatch one turn at a safe point. A lost response never grants permission to repeat a turn. */
export async function dispatchBatch(box: BotInbox, port: BatchPort) {
  for (const to of box.waiting()) {
    const lease = port.tryAcquire(to)
    if (!lease) continue
    try {
      const batch = box.start(
        to,
        (m) => port.allowed(m),
        (messages) => port.fits(messages),
      )
      if (!batch) continue
      const token = batch.id
      try {
        await port.run(batch, (id, outcome) => {
          if (outcome.phase !== 'completed' && outcome.phase !== 'failed') throw new Error('Invalid outcome')
          box.report(id, token, outcome.phase, outcome.result)
        })
      } finally {
        box.closeBatch(token)
      }
      return token
    } finally {
      lease.release()
    }
  }
}
