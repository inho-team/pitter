import { TICKET_STATUSES, type AgentStatus, type TreeRepo } from '@pitter/protocol'
import type { ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import { ChevronDown, StarIcon } from '../theme/icons.js'
import { navRow, type Guide } from './tree-parts.js'
import type { RepoNode, WorktreeNode } from './worktree-lineage.js'
import type { SortOrder } from './workspace-list.js'
const DOT: Record<AgentStatus, string> = {
  attention: 'var(--need)',
  working: 'var(--work-dot, var(--status-work))',
  idle: 'var(--idle-dot)',
  unknown: 'var(--idle-dot)',
}

/** Most urgent session in the worktree. */
export function StatusDot({ status }: { status: AgentStatus }) {
  const { t } = useI18n()
  const label = t(`agent.status.${status}`)
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-status={status}
      style={{ flex: 'none', width: 7, height: 7, borderRadius: '50%', background: DOT[status] }}
    />
  )
}

export function CardGroups({
  sort,
  pinned,
  pinnedKey,
  pinnedOpen,
  toggle,
  list,
  worktreeRows,
}: {
  sort: SortOrder
  pinned: WorktreeNode[]
  pinnedKey: string
  pinnedOpen: boolean
  toggle(key: string): void
  list: RepoNode[]
  worktreeRows(node: WorktreeNode, home: TreeRepo | undefined, level: number, guide: Guide): ReactNode
}) {
  const { t } = useI18n()
  return (
    <>
      {pinned.length > 0 && (
        <div data-kind="pinned" role="group" aria-label={t('settings.pinGroup')}>
          <button
            className="row"
            {...navRow(1, { key: pinnedKey, open: pinnedOpen })}
            aria-expanded={pinnedOpen}
            onClick={() => toggle(pinnedKey)}
            style={{
              display: 'flex',
              width: '100%',
              alignItems: 'center',
              gap: 8,
              padding: '7px 8px',
              fontWeight: 600,
            }}
          >
            <ChevronDown size={10} style={{ transform: pinnedOpen ? 'rotate(0deg)' : 'rotate(-90deg)' }} />
            <StarIcon size={14} color="var(--accent)" />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {t('settings.pinGroup')}
            </span>
            <span className="mono" style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--muted)' }}>
              {pinned.length}
            </span>
          </button>
          {pinnedOpen &&
            pinned.map((node, i) => worktreeRows(node, undefined, 2, { rails: [], last: i === pinned.length - 1 }))}
        </div>
      )}
      {sort === 'status' &&
        [...TICKET_STATUSES, 'unset' as const].map((status) => {
          const nodes = list
            .flatMap((n) => n.roots)
            .filter((n) => (n.wt.board?.status ?? 'unset') === status)
            .sort((a, b) => (a.wt.board?.order ?? 0) - (b.wt.board?.order ?? 0))
          if (!nodes.length) return null
          const label = status === 'unset' ? t('panel.unset') : t(`ticket.status.${status}`)
          return (
            <div key={status} role="group" aria-label={label}>
              <div className="lbl" style={{ padding: 8 }}>
                {label} · {nodes.length}
              </div>
              {nodes.map((n, i) => worktreeRows(n, n.repo, 2, { rails: [], last: i === nodes.length - 1 }))}
            </div>
          )
        })}
    </>
  )
}
