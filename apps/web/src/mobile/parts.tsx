import { Unread } from '../chrome/Attention.js'
import type { AgentStatus, AgentSummary } from '@pitter/protocol'
import type { CSSProperties, ReactNode } from 'react'
import { EngineMark } from '../agent/EngineMark.js'
import { dotColor } from '../chrome/TabMarks.js'
import { useI18n } from '../i18n/index.js'

/** The mobile 44×44 icon button (touch target in section 5.0). */
export function IconButton(p: {
  label: string
  disabled?: boolean
  onClick(): void
  children: ReactNode
  style?: CSSProperties
}) {
  return (
    <button
      aria-label={p.label}
      title={p.label}
      disabled={p.disabled}
      onClick={p.onClick}
      style={{
        width: 44,
        height: 44,
        flex: 'none',
        borderRadius: 12,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: 'var(--text3)',
        ...p.style,
        ...(p.disabled ? { opacity: 0.45 } : {}),
      }}
    >
      {p.children}
    </button>
  )
}

export function StatusDot({ status }: { status: AgentStatus | undefined }) {
  const color = dotColor(status)
  return color ? (
    <span
      aria-hidden="true"
      data-dot={status}
      style={{ width: 6, height: 6, flex: 'none', borderRadius: '50%', background: color }}
    />
  ) : null
}

/** One agent session row (engine mark + title + status dot). */
export function SessionRow({ s, onClick, indent = 0 }: { s: AgentSummary; onClick(): void; indent?: number }) {
  return (
    <button
      onClick={onClick}
      style={{
        width: '100%',
        height: 44,
        padding: `0 14px 0 ${14 + indent}px`,
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        textAlign: 'left',
        borderTop: '1px solid var(--line)',
        color: 'var(--text2)',
      }}
    >
      <EngineMark agent={s.agent} size={17} />
      <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {s.title}
      </span>
      <SessionDots s={s} />
    </button>
  )
}

export function SessionDots({ s }: { s: AgentSummary | undefined }) {
  const { t } = useI18n()
  return (
    <>
      <Unread s={s} />
      <StatusDot status={s?.status} />
      {s && dotColor(s.status) && (
        <span
          style={{ flex: 'none', fontSize: 12, color: s.status === 'attention' ? 'var(--redtext)' : 'var(--muted)' }}
        >
          {t(`agent.status.${s.status}`)}
        </span>
      )}
    </>
  )
}
