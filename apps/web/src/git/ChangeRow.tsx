import type { GitChange, GitCompareFile } from '@pitter/protocol'
import type { ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import './change-row.css'
import { FileTypeIcon } from './FileTypeIcon.js'
import { UndoIcon } from '../theme/icons.js'

export const STATUS_COLOR: Record<GitChange['status'], string> = {
  M: 'var(--hash)',
  A: 'var(--green)',
  U: 'var(--green)',
  D: 'var(--redtext)',
  R: 'var(--blue)',
  C: 'var(--blue)',
}

/** One changed file row. Pressing it opens the diff. */
export function ChangeRow(p: {
  tree?: boolean
  change: GitChange | GitCompareFile
  touch?: boolean | undefined
  /** What goes in front (a checkbox). */
  lead?: ReactNode
  onToggle?: (() => void) | undefined
  busy?: boolean
  onOpen(): void
  /** If present, shows the discard button. */
  onDiscard?: (() => void) | undefined
}) {
  const { t } = useI18n()
  const { change: c } = p
  const slash = c.path.lastIndexOf('/')
  const name = c.path.slice(slash + 1)
  const staged = 'area' in c && c.area === 'staged'
  const toggle = t(staged ? 'git.unstage' : 'git.stage')
  const discard = t('discard.one', { path: c.path })
  const stats = (
    <span className="change-stats">
      <span style={{ color: 'var(--green)' }}>{c.added !== undefined && '+' + c.added}</span>
      <span style={{ color: 'var(--redtext)' }}>{!!c.removed && '−' + c.removed}</span>
    </span>
  )
  return (
    <div
      className="mono change-row"
      data-touch={p.touch || undefined}
      style={{
        minHeight: p.touch ? 44 : 36,
        display: 'flex',
        alignItems: 'center',
        gap: p.touch ? 3 : 5,
        fontSize: p.touch ? 12.5 : 12,
      }}
    >
      {p.lead}
      <span style={{ width: 10, flex: 'none', color: STATUS_COLOR[c.status] }}>
        {c.status === 'U' ? 'A' : c.status}
      </span>
      <FileTypeIcon entry={{ name, dir: false }} open={false} />
      <button
        aria-label={c.path}
        onClick={p.onOpen}
        title={c.oldPath ? `${c.oldPath} → ${c.path}` : c.path}
        className="mono"
        style={{
          flex: 1,
          minWidth: 0,
          minHeight: 'inherit',
          textAlign: 'left',
          fontSize: 'inherit',
          color: 'var(--text)',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        <strong>{name}</strong>
        {!p.tree && slash > 0 && (
          <span dir="rtl" className="change-parent">
            <bdi dir="ltr">{c.path.slice(0, slash)}</bdi>
          </span>
        )}
        {p.touch && stats}
      </button>
      <div className="change-end">
        {!p.touch && stats}
        <div className="change-actions">
          <button title={t('git.diff')} aria-label={t('git.diff')} aria-description={c.path} onClick={p.onOpen}>
            <svg aria-hidden width="15" height="15" viewBox="0 0 16 16" stroke="currentColor" fill="none">
              <rect x="1" y="2" width="14" height="12" rx="2" />
              <path d="M8 2v12M3 8h3m4 0h3m-1.5-1.5v3" />
            </svg>
          </button>
          {p.onDiscard && (
            <button aria-label={discard} title={discard} onClick={p.onDiscard}>
              <UndoIcon size={p.touch ? 17 : 14} />
            </button>
          )}
          {p.onToggle && (
            <button disabled={p.busy} title={toggle} aria-label={toggle} aria-description={c.path} onClick={p.onToggle}>
              {staged ? '−' : '+'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
