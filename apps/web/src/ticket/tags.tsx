import { memberStatus, type AgentSummary, type Member, type Ticket, type TicketStatus } from '@pitter/protocol'
import type { CSSProperties } from 'react'
import { useI18n } from '../i18n/index.js'

/** Tag colors from mockup section 4.0.5. Other tags are gray. */
const TAGS: Record<string, { bg: string; fg: string }> = {
  gui: { bg: 'var(--tagblue)', fg: 'var(--blue)' },
  editor: { bg: 'var(--taggreen)', fg: 'var(--green)' },
  windows: { bg: 'var(--tagamber)', fg: 'var(--hash)' },
  wiki: { bg: 'var(--tagpurple)', fg: 'var(--purple)' },
}
export const KNOWN_TAGS = ['GUI', 'Editor', 'Windows', 'Wiki', 'Release']

export function TagPill({ tag, style }: { tag: string; style?: CSSProperties }) {
  if (!tag) return null
  const c = TAGS[tag.toLowerCase()] ?? { bg: 'var(--taggray)', fg: 'var(--text3)' }
  return (
    <span
      style={{ padding: '1px 6px', borderRadius: 4, background: c.bg, color: c.fg, whiteSpace: 'nowrap', ...style }}
    >
      {tag}
    </span>
  )
}

/** Kanban column dot colors (mockup section 4.7). */
export const STATUS_DOT: Record<TicketStatus, string> = {
  todo: 'var(--muted2)',
  progress: 'var(--hash)',
  review: 'var(--purple)',
  done: 'var(--blue)',
}

/** Order of the list groups (mockup sections 4.0.5 and 5.5): In progress → To do → Review → Done. */
export const LIST_ORDER: TicketStatus[] = ['progress', 'todo', 'review', 'done']

/** Assignee dot color: follows the assigned member's state. Unassigned is muted2. */
export function assigneeDot(m: Member | undefined, agents: Record<string, AgentSummary[]>): string {
  if (!m) return 'var(--muted2)'
  const s = memberStatus(m, agents)
  return s === 'need' ? 'var(--need)' : s === 'work' ? 'var(--hash)' : s === 'done' ? 'var(--blue)' : 'var(--muted2)'
}

/** Says that the assigned bot waits for an answer. Its other states would repeat the ticket's own status. */
export function BotState({ m, agents }: { m: Member | undefined; agents: Record<string, AgentSummary[]> }) {
  const { t } = useI18n()
  if (!m || memberStatus(m, agents) !== 'need') return null
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--redtext)' }}>
      <span
        aria-hidden="true"
        style={{ width: 6, height: 6, borderRadius: '50%', background: assigneeDot(m, agents) }}
      />
      {t('team.status.need')}
    </span>
  )
}

export const assigneeOf = (t: Ticket, members: Member[]) =>
  t.assigneeId ? members.find((m) => m.id === t.assigneeId) : undefined
