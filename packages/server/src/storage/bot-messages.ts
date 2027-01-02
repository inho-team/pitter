import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { linkSync, lstatSync, readFileSync, unlinkSync, writeFileSync } from '../diagnostics/sync-fs.js'
import { transactions } from './transactions.js'

export type Address = { hostId: string; sessionId: string }
export type Letter = {
  id: string
  project: string
  sender: Address
  recipient: Address
  thread: string
  body: string
  header: string
  attachments: string[]
  kind: 'request' | 'status' | 'ack'
}
type Phase =
  'accepted' | 'stored' | 'delivered' | 'read' | 'processing' | 'replied' | 'completed' | 'failed' | 'cancelled'
export type Message = Letter & {
  inbox?: { action: 'question' | 'handoff' | 'status' | 'heartbeat' | 'ack' | 'result' | 'error'; replyTo?: string }
  sequence: number
  created: number
  phase: Phase
  owner?: string
  result?: string
  attempts: number
  checks: number
  due: number | null
  lastSent?: number
  error?: string
  review?: string
}
export type Scope = (m: Pick<Letter, 'project' | 'recipient' | 'sender'>) => boolean
export type Event = {
  at: number
  action: string
  detail?: string
  sender?: Address
  recipient?: Address
  text_len?: number
  text_hmac?: string
  send_id?: string
  attempt?: number
  diagnostic?: 'duplicate resend suspected'
}
export const address = (a: Address) => JSON.stringify([a.hostId, a.sessionId])
const final = (m: Message) => ['completed', 'failed', 'cancelled'].includes(m.phase)
const statusOnly = (m: Message) => !['accepted', 'stored'].includes(m.phase)
const delay = 30_000
const budget = 10

function matches(m: Message, q: Letter) {
  return (
    m.project === q.project &&
    address(m.sender) === address(q.sender) &&
    address(m.recipient) === address(q.recipient) &&
    m.body === q.body &&
    m.thread === q.thread &&
    m.kind === q.kind &&
    JSON.stringify(m.attachments) === JSON.stringify(q.attachments)
  )
}

/** One authoritative server per message. All competing devices claim through this connection or another connection to the same database. */
export class Mailbox {
  private journalKey?: Buffer
  private readonly tx
  constructor(
    protected readonly db: DatabaseSync,
    private readonly now: () => number = Date.now,
  ) {
    this.tx = transactions(db)
    db.exec(`
      CREATE TABLE IF NOT EXISTS bot_letters(
        id TEXT PRIMARY KEY NOT NULL, recipient TEXT NOT NULL, seq INTEGER NOT NULL,
        due INTEGER, waiting INTEGER NOT NULL, data TEXT NOT NULL, UNIQUE(recipient,seq)
      );
      CREATE INDEX IF NOT EXISTS bot_due ON bot_letters(due) WHERE due IS NOT NULL;
      CREATE INDEX IF NOT EXISTS bot_waiting ON bot_letters(recipient,seq) WHERE waiting=1;
      CREATE TABLE IF NOT EXISTS bot_queue(
        ticket INTEGER PRIMARY KEY AUTOINCREMENT, recipient TEXT NOT NULL, id TEXT UNIQUE NOT NULL
      );
      CREATE INDEX IF NOT EXISTS bot_queue_order ON bot_queue(recipient,ticket);
      CREATE TABLE IF NOT EXISTS bot_events(
        id TEXT NOT NULL, event TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS bot_history ON bot_events(id);
      CREATE INDEX IF NOT EXISTS bot_repeats ON bot_events(
        json_extract(event,'$.text_hmac'),json_extract(event,'$.action'),json_extract(event,'$.at')
      ) WHERE json_extract(event,'$.text_hmac') IS NOT NULL;
      CREATE TABLE IF NOT EXISTS bot_wakes(project TEXT NOT NULL, thread TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS bot_wake_time ON bot_wakes(at);
      CREATE TABLE IF NOT EXISTS bot_effects(
        id TEXT NOT NULL, name TEXT NOT NULL, token TEXT UNIQUE NOT NULL, result TEXT, PRIMARY KEY(id,name)
      );
    `)
  }

  protected atomic<T>(work: () => T): T {
    let result!: T
    this.tx.transaction(() => {
      result = work()
    })
    return result
  }

  protected lookup(id: string): Message | undefined {
    const row = this.db.prepare('SELECT data FROM bot_letters WHERE id=?').get(id)
    return row && JSON.parse(String(row.data))
  }

  // BEGIN IMMEDIATE serializes first use across connections to this mailbox.
  private loadJournalKey() {
    try {
      const file = this.db.location()
      if (!file) return randomBytes(32)
      const path = file + '.send-text.key'
      const stat = lstatSync(path, { throwIfNoEntry: false })
      if (!stat) {
        // Publish a complete key without replacing an existing one.
        const temp = path + '.' + randomUUID()
        writeFileSync(temp, randomBytes(32), { mode: 0o600, flag: 'wx', flush: true })
        try {
          linkSync(temp, path)
        } finally {
          unlinkSync(temp)
        }
      } else if (!stat.isFile() || stat.size !== 32) return
      const key = readFileSync(path)
      return key.length === 32 ? key : undefined
    } catch {
      // Delivery must still work without diagnostics. Retry key access on the next event.
      return
    }
  }

  private journal(m: Message, event: Event) {
    event.sender = { hostId: m.sender.hostId, sessionId: m.sender.sessionId }
    event.recipient = { hostId: m.recipient.hostId, sessionId: m.recipient.sessionId }
    event.text_len = Buffer.byteLength(m.body)
    if (event.action !== 'accepted') {
      event.send_id = m.id
      event.attempt = m.attempts
    }
    const key = this.journalKey ?? this.loadJournalKey()
    if (!key) return
    this.journalKey = key
    const hash = createHmac('sha256', key).update(m.body).digest('hex').slice(0, 16)
    event.text_hmac = hash
    // Compare different messages at the same stage, excluding scheduler retries.
    const repeated = this.db
      .prepare(
        `
      SELECT 1 FROM bot_events WHERE json_extract(event,'$.text_hmac') IS NOT NULL
      AND json_extract(event,'$.text_hmac')=? AND json_extract(event,'$.action')=?
      AND json_extract(event,'$.at')>? AND json_extract(event,'$.at')<=?
      AND id<>? AND json_extract(event,'$.sender')=? AND json_extract(event,'$.recipient')=? LIMIT 1
    `,
      )
      .get(
        hash,
        event.action,
        event.at - 60_000,
        event.at,
        m.id,
        JSON.stringify(event.sender),
        JSON.stringify(event.recipient),
      )
    if (repeated) event.diagnostic = 'duplicate resend suspected'
  }

  protected record(m: Message, action: string, detail?: string) {
    if (m.inbox && m.kind === 'request' && (m.phase !== 'stored' || m.review))
      this.db.prepare('DELETE FROM bot_queue WHERE id=?').run(m.id)
    const waiting = m.due !== null && !statusOnly(m)
    this.db
      .prepare(
        `INSERT INTO bot_letters VALUES(?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET data=excluded.data, due=excluded.due, waiting=excluded.waiting`,
      )
      .run(m.id, address(m.recipient), m.sequence, m.due, Number(waiting), JSON.stringify(m))
    const event: Event = { at: this.now(), action, detail }
    if (action === 'accepted' || action === 'send' || (action === 'processing' && m.inbox)) this.journal(m, event)
    this.db.prepare('INSERT INTO bot_events VALUES(?,?)').run(m.id, JSON.stringify(event))
    return m
  }

  accept(q: Letter) {
    return this.atomic(() => this.insert(q))
  }

  protected insert(q: Letter, inbox?: Message['inbox']) {
    const old = this.lookup(q.id)
    if (old) {
      if (!matches(old, q) || JSON.stringify(old.inbox) !== JSON.stringify(inbox))
        throw new Error('Message ID already used')
      return old
    }
    const row = this.db.prepare('SELECT MAX(seq) AS last FROM bot_letters WHERE recipient=?').get(address(q.recipient))
    const created = this.now()
    const m: Message = {
      ...q,
      inbox,
      created,
      sequence: Number(row?.last) + 1,
      phase: 'accepted',
      attempts: 0,
      checks: 0,
      due: created,
    }
    this.record(m, 'accepted')
    if (inbox || q.kind !== 'request') {
      m.phase = 'stored'
      m.due = null
      this.record(m, 'stored')
      if (inbox && m.kind === 'request')
        this.db.prepare('INSERT INTO bot_queue(recipient,id) VALUES(?,?)').run(address(m.recipient), m.id)
    }
    return m
  }

  inspect(id: string, allowed: Scope) {
    const message = this.lookup(id)
    if (!message || !allowed(message)) return
    const history: Event[] = this.db
      .prepare('SELECT event FROM bot_events WHERE id=? ORDER BY rowid')
      .all(id)
      .map((r) => JSON.parse(String(r.event)))
    return { message, history }
  }

  pending(allowed: Scope) {
    return this.db
      .prepare(
        "SELECT data FROM bot_letters WHERE due IS NOT NULL OR json_extract(data,'$.review') IS NOT NULL ORDER BY rowid",
      )
      .all()
      .map((r): Message => JSON.parse(String(r.data)))
      .filter(allowed)
  }

  /** Only the earliest undelivered request for each recipient can be scheduled, even during backoff. */
  ready(limit = 50) {
    return this.db
      .prepare(
        `SELECT id FROM bot_letters AS m WHERE due<=? AND
      (waiting=0 OR NOT EXISTS(SELECT 1 FROM bot_letters AS p
        WHERE p.waiting=1 AND p.recipient=m.recipient AND p.seq<m.seq))
      ORDER BY due,rowid LIMIT ?`,
      )
      .all(this.now(), limit)
      .map((r) => String(r.id))
  }

  private update(id: string, change: (m: Message) => Message | undefined) {
    return this.atomic(() => {
      const m = this.lookup(id)
      if (!m || final(m)) return
      return change(m)
    })
  }

  /** New IDs in a back-and-forth conversation share a rolling wake budget across restarts. */
  private wake(m: Message, now: number) {
    this.db.prepare('DELETE FROM bot_wakes WHERE at<=?').run(now - 60_000)
    const used = this.db
      .prepare('SELECT count(*) AS n FROM bot_wakes WHERE project=? AND thread=?')
      .get(m.project, m.thread)
    if (Number(used?.n) >= budget) {
      m.review = 'thread wake limit'
      m.due = null
      this.record(m, 'review', m.review)
      return false
    }
    this.db.prepare('INSERT INTO bot_wakes VALUES(?,?,?)').run(m.project, m.thread, now)
    return true
  }

  /** Persist the next retry before handing work to a transport. A refused slot consumes no attempt. */
  take(id: string, admit: (m: Message) => 'ready' | 'busy' | 'closed' | 'revoked' | 'moved') {
    return this.update(id, (m) => {
      const now = this.now()
      if (m.due === null || m.due > now) return
      if (
        !statusOnly(m) &&
        this.db
          .prepare('SELECT 1 FROM bot_letters WHERE waiting=1 AND recipient=? AND seq<?')
          .get(address(m.recipient), m.sequence)
      )
        return
      const decision = admit(m)
      if (decision !== 'ready' && decision !== 'busy') {
        m.phase = 'cancelled'
        m.due = null
        this.record(m, 'cancelled', decision)
        return
      }
      const check = statusOnly(m)
      const count = check ? m.checks : m.attempts
      if (count >= budget || now - m.created >= 86_400_000) {
        m.review = check ? 'missing result' : 'delivery unconfirmed'
        m.due = null
        this.record(m, 'review', m.review)
        return
      }
      if (decision === 'busy') return
      m.due = now + delay * 2 ** count
      if (check) {
        m.checks++
        this.record(m, 'status')
        return m
      }
      if (!this.wake(m, now)) return
      m.lastSent = now
      m.attempts++
      return this.record(m, 'send')
    })
  }

  deliveryError(id: string, attempt: number, reason: 'offline' | 'unknown' | 'rejected') {
    return this.update(id, (m) => {
      if (statusOnly(m) || m.attempts !== attempt || m.due === null) return
      m.error = reason
      return this.record(m, 'error', reason)
    })
  }

  statusError(id: string, check: number) {
    return this.update(id, (m) => {
      if (!statusOnly(m) || m.checks !== check || m.due === null) return
      m.error = 'status unavailable'
      return this.record(m, 'error', m.error)
    })
  }

  receipt(id: string, to: Address, step: 'stored' | 'delivered' | 'read') {
    return this.update(id, (m) => {
      if (address(to) !== address(m.recipient) || m.kind !== 'request' || !m.attempts) return
      const order = ['accepted', 'stored', 'delivered', 'read', 'processing', 'replied']
      if (order.indexOf(step) <= order.indexOf(m.phase)) return
      m.phase = step
      delete m.error
      if (step !== 'stored') {
        delete m.review
        m.due = this.now() + delay
      }
      return this.record(m, step)
    })
  }

  claim(id: string, to: Address, worker: string) {
    return this.update(id, (m) => {
      if (!worker || m.owner || m.phase !== 'read' || address(to) !== address(m.recipient)) return
      m.owner = worker
      m.phase = 'processing'
      return this.record(m, 'processing', worker)
    })
  }

  report(id: string, worker: string, phase: 'replied' | 'completed' | 'failed', result: string) {
    return this.update(id, (m) => {
      if (m.owner !== worker || !result.trim()) return
      if (phase === 'completed' && this.unresolved(id)) return
      m.phase = phase
      if (final(m)) {
        m.result = result
        m.due = null
        delete m.review
      }
      return this.record(m, phase, result)
    })
  }

  cancel(id: string, allowed: Scope) {
    return this.update(id, (m) => {
      if (!allowed(m)) return
      m.phase = 'cancelled'
      m.due = null
      delete m.review
      return this.record(m, 'cancelled')
    })
  }

  private unresolved(id: string) {
    return this.db.prepare('SELECT 1 FROM bot_effects WHERE id=? AND result IS NULL').get(id)
  }

  /** Only the caller receiving "start" may run the action. Losing a response requires reconciliation. */
  beginEffect(id: string, worker: string, name: string) {
    return this.atomic(() => {
      const m = this.lookup(id)
      if (!m || m.owner !== worker || !name.trim()) return
      const old = this.db.prepare('SELECT token,result FROM bot_effects WHERE id=? AND name=?').get(id, name)
      if (old)
        return old.result === null
          ? { state: 'unknown' as const, token: String(old.token) }
          : { state: 'recorded' as const, token: String(old.token), result: String(old.result) }
      if (final(m) || (m.inbox && m.review) || this.unresolved(id)) return
      const token = randomUUID()
      this.db.prepare('INSERT INTO bot_effects VALUES(?,?,?,NULL)').run(id, name, token)
      this.record(m, 'effect started', name)
      return { state: 'start' as const, token }
    })
  }

  finishEffect(id: string, worker: string, token: string, result: string) {
    return this.atomic(() => {
      const m = this.lookup(id)
      if (!m || m.owner !== worker || !result.trim()) return
      if (
        !this.db
          .prepare('UPDATE bot_effects SET result=? WHERE id=? AND token=? AND result IS NULL')
          .run(result, id, token).changes
      )
        return
      return this.record(m, 'effect recorded', result)
    })
  }
}
