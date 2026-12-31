import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { address, Mailbox, type Address, type Message, type Scope } from './bot-messages.js'

type Envelope = Pick<Message, 'project' | 'recipient' | 'thread' | 'body'> & {
  key: string
  action: NonNullable<Message['inbox']>['action']
  replyTo?: string
}
export type Batch = { id: string; recipient: Address; messages: Message[] }
export type Outcome = { phase: 'completed' | 'failed'; result: string }
export type WaitReason = 'slots' | 'busy' | 'hook' | 'ready'

function kind(action: Envelope['action']): Message['kind'] {
  switch (action) {
    case 'question':
    case 'handoff':
      return 'request'
    case 'ack':
      return 'ack'
    case 'status':
    case 'heartbeat':
    case 'result':
    case 'error':
      return 'status'
    default:
      throw new Error('Unknown inbox action')
  }
}

/** Receiver-side storage. The transport supplies the authenticated sender and current project scope. */
export class BotInbox extends Mailbox {
  constructor(db: DatabaseSync, now?: () => number, ledger?: ConstructorParameters<typeof Mailbox>[2]) {
    super(db, now, ledger)
    db.exec(`
      CREATE TABLE IF NOT EXISTS bot_batches(
        recipient TEXT PRIMARY KEY NOT NULL, batch TEXT UNIQUE NOT NULL, ids TEXT NOT NULL
      );
    `)
  }

  receive(sender: Address, q: Envelope, allowed: Scope) {
    const { project, recipient, thread, body, key, action, replyTo } = q
    if (
      ![sender.hostId, sender.sessionId, recipient.hostId, recipient.sessionId, project, thread, body, key].every(
        (value) => typeof value === 'string' && value.trim(),
      ) ||
      !allowed({ sender, recipient, project })
    )
      throw new Error('Invalid message or scope')
    const id = JSON.stringify([sender.hostId, sender.sessionId, key])
    const letter = { id, sender, recipient, project, thread, body, kind: kind(action), header: '', attachments: [] }
    return this.atomic(() => {
      if (replyTo !== undefined || action === 'result' || action === 'error') {
        const original = replyTo && this.lookup(replyTo)
        if (
          !original ||
          original.project !== project ||
          original.thread !== thread ||
          address(original.recipient) !== address(sender) ||
          address(original.sender) !== address(recipient)
        )
          throw new Error('Invalid reply target')
      }
      const m = this.insert(letter, { action, replyTo })
      return { id, sequence: m.sequence, created: m.created, phase: m.phase }
    })
  }

  /** Project-scoped projection. A caller can supply the current admission reason without taking a slot. */
  status(project: string, to: Address, allowed: Scope, reason: WaitReason) {
    const rows = this.db
      .prepare(
        `SELECT data, q.ticket, b.batch FROM bot_letters l
         LEFT JOIN bot_queue q ON q.id=l.id
         LEFT JOIN bot_batches b ON b.recipient=l.recipient
         WHERE l.recipient=? AND json_extract(data,'$.project')=? AND json_extract(data,'$.inbox') IS NOT NULL
         ORDER BY l.seq`,
      )
      .all(address(to), project)
    const messages = []
    let waiting = 0
    let running = false
    for (const row of rows) {
      const m: Message = JSON.parse(String(row.data))
      if (!allowed(m)) continue
      if (row.ticket !== null) waiting++
      if (row.batch !== null) running = true
      messages.push({
        id: m.id,
        batch: m.owner,
        phase: m.phase,
        result: m.result,
        review: m.review,
        replyTo: m.inbox?.replyTo,
      })
    }
    return {
      messages,
      waiting,
      queuedTurns: waiting && !running ? 1 : 0,
      reason: waiting ? (running ? 'busy' : reason) : undefined,
    }
  }

  /** Keep a running session reserved until the executor exits, even after its last reply. */
  waiting() {
    return this.db
      .prepare(
        `SELECT recipient FROM bot_queue
      WHERE recipient NOT IN (SELECT recipient FROM bot_batches)
      GROUP BY recipient ORDER BY MIN(ticket)`,
      )
      .all()
      .map((r): Address => {
        const [hostId, sessionId] = JSON.parse(String(r.recipient))
        return { hostId, sessionId }
      })
  }

  /** Called only at the head of admission. No external work runs under the write lock. */
  start(to: Address, allowed: Scope, fits: (messages: Message[]) => boolean): Batch | undefined {
    return this.atomic(() => {
      const recipient = address(to)
      if (this.db.prepare('SELECT 1 FROM bot_batches WHERE recipient=?').get(recipient)) return
      const rows = this.db.prepare('SELECT id FROM bot_queue WHERE recipient=? ORDER BY ticket LIMIT 20').all(recipient)
      const messages: Message[] = []
      const id = randomUUID()
      for (const row of rows) {
        const m = this.lookup(String(row.id))!
        if (!allowed(m)) {
          m.phase = 'cancelled'
          this.record(m, 'cancelled', 'revoked')
          continue
        }
        if (messages.length && messages[0]!.project !== m.project) break
        if (!fits([...messages, m])) {
          if (messages.length) break
          m.review = 'exceeds turn budget'
          this.record(m, 'review', m.review)
          continue
        }
        if (!messages.length && !this.withinBudget(m)) return
        m.phase = 'read'
        this.record(m, 'read')
        m.owner = id
        m.phase = 'processing'
        messages.push(this.record(m, 'processing', id))
      }
      if (!messages.length) return
      this.db
        .prepare('INSERT INTO bot_batches VALUES(?,?,?)')
        .run(recipient, id, JSON.stringify(messages.map((m) => m.id)))
      return { id, recipient: to, messages }
    })
  }

  active() {
    return this.db
      .prepare('SELECT batch,ids FROM bot_batches')
      .all()
      .map((r) => ({
        id: String(r.batch),
        ids: JSON.parse(String(r.ids)) as string[],
      }))
  }

  /** After exit or confirmed worker loss, reconcile durable replies before marking unknown work for review. */
  closeBatch(batch: string) {
    this.atomic(() => {
      const row = this.db.prepare('SELECT ids FROM bot_batches WHERE batch=?').get(batch)
      if (!row) return
      for (const id of JSON.parse(String(row.ids))) {
        const m = this.lookup(id)!
        if (m.phase !== 'processing' && m.phase !== 'replied') continue
        m.review = 'execution outcome unknown'
        this.record(m, 'review', m.review)
      }
      this.db.prepare('DELETE FROM bot_batches WHERE batch=?').run(batch)
    })
  }
}
