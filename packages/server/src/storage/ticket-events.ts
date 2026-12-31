import type { DatabaseSync } from 'node:sqlite'
import type { Ticket, TicketActivityEvent, TicketComment, TicketEventPage } from '@pitter/protocol'

export type Activity = Omit<TicketActivityEvent, 'id'>
export type Actor = Activity['actor']

export function migrateTicketEvents(db: DatabaseSync) {
  db.exec(`CREATE TABLE ticket_events(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    actor TEXT NOT NULL CHECK(json_valid(actor)),
    data TEXT NOT NULL CHECK(json_valid(data)),
    created_at INTEGER NOT NULL,
    comment_id TEXT,
    UNIQUE(ticket_id,comment_id)
  );
  CREATE INDEX ticket_events_page ON ticket_events(ticket_id,id);
  CREATE INDEX ticket_events_others ON ticket_events(ticket_id,id)
    WHERE json_extract(actor,'$.kind') <> 'user';`)
  const repo = ticketEvents(db)
  for (const row of db.prepare("SELECT value FROM tickets WHERE json_type(value,'$.comments')='array'").iterate()) {
    const ticket: Ticket = JSON.parse(String(row.value))
    repo.importComments(ticket)
  }
}

export function commentActivity(
  comment: TicketComment & { authorId?: string; authorKind?: string },
  fallback?: Actor,
): Activity {
  const { authorId, authorKind, authorName } = comment
  const kind =
    authorKind === 'bot' || authorKind === 'cli' || authorKind === 'user'
      ? authorKind
      : (fallback?.kind ?? (authorName === 'CLI' ? 'cli' : authorName === 'Pitter' ? 'user' : 'unknown'))
  return {
    kind: 'commented',
    createdAt: comment.createdAt,
    actor: {
      kind,
      ...(authorName ? { name: authorName } : {}),
      ...(authorId || fallback?.id ? { id: authorId ?? fallback?.id } : {}),
    },
    data: { commentId: comment.id, body: comment.body },
  }
}

export function ticketEvents(db: DatabaseSync) {
  const insert = db.prepare(`INSERT INTO ticket_events(ticket_id,kind,actor,data,created_at,comment_id)
    VALUES(?,?,?,?,?,?) ON CONFLICT(ticket_id,comment_id) DO NOTHING`)
  const exists = db.prepare('SELECT 1 FROM ticket_events WHERE ticket_id=? AND comment_id=?')
  const cursors = db.prepare(`SELECT
    (SELECT max(id) FROM ticket_events WHERE ticket_id=?) AS last,
    (SELECT max(id) FROM ticket_events WHERE ticket_id=? AND json_extract(actor,'$.kind') <> 'user') AS others`)
  const page = db.prepare(
    'SELECT id,kind,actor,data,created_at FROM ticket_events WHERE ticket_id=? AND id>? ORDER BY id LIMIT 51',
  )
  function append(id: string, e: Activity) {
    insert.run(
      id,
      e.kind,
      JSON.stringify(e.actor),
      JSON.stringify(e.data),
      e.createdAt,
      e.kind === 'commented' ? String(e.data.commentId) : null,
    )
  }
  return {
    append,
    importComments(t: Ticket) {
      for (const c of t.comments ?? []) if (!exists.get(t.id, c.id)) append(t.id, commentActivity(c))
    },
    cursors(id: string): Pick<Ticket, 'lastEventId' | 'othersLastEventId'> {
      const row = cursors.get(id, id)!
      return {
        ...(row.last ? { lastEventId: Number(row.last) } : {}),
        ...(row.others ? { othersLastEventId: Number(row.others) } : {}),
      }
    },
    page(id: string, after: number): TicketEventPage {
      const rows = page.all(id, after)
      const events = rows.slice(0, 50).map((row) => ({
        id: Number(row.id),
        kind: row.kind as Activity['kind'],
        actor: JSON.parse(String(row.actor)),
        data: JSON.parse(String(row.data)),
        createdAt: Number(row.created_at),
      }))
      return { events, nextAfter: events.at(-1)?.id ?? after, hasMore: rows.length > 50 }
    },
  }
}
