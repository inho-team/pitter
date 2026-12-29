import { useRef, useState, useEffect } from 'react'
import type { GitPanelBodyModel } from './use-git-panel-body.js'
import { CheckpointButton } from './CheckpointButton.js'
import type { Translate } from '../i18n/index.js'
import { layers } from '../theme/layers.js'
import { BranchIcon, MoreIcon } from '../theme/icons.js'
import { BranchMenu } from './BranchMenu.js'
export function BranchToolbar({ model }: { model: GitPanelBodyModel }) {
  const { t, menu, setMenu, busy, status, branches, run, branchName } = model
  return (
    <div style={{ position: 'relative', display: 'flex', gap: 4 }}>
      <button
        title={t('git.checkoutBranch')}
        aria-label={`${t('git.checkoutBranch')} ${branchName}`}
        aria-expanded={menu}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={() => setMenu((m) => !m)}
        className="ui-input small"
        style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 6, minHeight: model.touch ? 44 : undefined }}
      >
        <BranchIcon size={13} stroke={2.2} color="var(--green)" />
        <span
          className="mono"
          style={{
            flex: 1,
            minWidth: 0,
            textAlign: 'left',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {branchName}
        </span>
        <span style={{ fontSize: 10, color: 'var(--muted)' }}>⌄</span>
      </button>
      {status.behind > 0 && (
        <button
          disabled={busy}
          onClick={() => void run({ op: 'pull' })}
          className="ui-btn small tight"
          style={{ minHeight: model.touch ? 44 : undefined }}
        >
          {t('git.pull', { n: status.behind })}
        </button>
      )}
      {status.ahead > 0 && (
        <button
          disabled={busy}
          onClick={() => void run({ op: 'push' })}
          className="ui-btn small tight primary"
          style={{ minHeight: model.touch ? 44 : undefined }}
        >
          {t('git.push', { n: status.ahead })}
        </button>
      )}
      <MoreActions model={model} />
      {menu && (
        <BranchMenu
          branches={branches ?? []}
          ahead={status.ahead}
          onDismiss={() => setMenu(false)}
          onPick={(b) => {
            setMenu(false)
            if (!b.current) void run({ op: 'switch', name: b.name, kind: b.kind })
          }}
          onCreate={(name) => {
            setMenu(false)
            void run({ op: 'switch', name, kind: 'new' })
          }}
        />
      )}
    </div>
  )
}

function MoreActions({ model }: { model: GitPanelBodyModel }) {
  const { client, worktree, touch, t, git, run, busy, setMenu } = model
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    function outside(event: Event) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false)
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !root.current?.querySelector('[role="dialog"]')) {
        setOpen(false)
        button.current?.focus()
      }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])
  const size = touch ? 44 : 32
  return (
    <div ref={root}>
      <button
        ref={button}
        aria-expanded={open}
        aria-label={t('git.more')}
        title={t('git.more')}
        onClick={() => {
          setMenu(false)
          setOpen(!open)
        }}
        className="ui-tool"
        style={{ width: size, height: size }}
      >
        <MoreIcon size={17} />
      </button>
      {open && (
        <div
          role="group"
          aria-label={t('git.more')}
          style={{
            position: 'absolute',
            right: 0,
            top: 'calc(100% + 4px)',
            zIndex: layers.drawer,
            background: 'var(--menu)',
            border: '1px solid var(--line3)',
            borderRadius: 8,
            padding: 6,
            display: 'grid',
            gap: 4,
            boxShadow: '0 8px 24px rgba(0,0,0,.22)',
          }}
        >
          <button
            className="ui-btn small"
            style={{ minHeight: size }}
            disabled={busy}
            onClick={() => {
              setOpen(false)
              void run({ op: 'fetch' })
            }}
          >
            {t('git.fetch')}
          </button>
          <CheckpointButton client={client} at={worktree} phone={!!touch} refresh={git.refresh} />
          <UnavailableActions t={t} />
          <label title={t('git.notInOrca')} style={{ fontSize: 11.5, color: 'var(--muted)', padding: 6 }}>
            <input type="checkbox" disabled />
            {t('git.amend')}
          </label>
        </div>
      )}
    </div>
  )
}

function UnavailableActions({ t }: { t: Translate }) {
  return (['git.stash', 'git.popStash', 'git.merge', 'git.rebase'] as const).map((k) => (
    <button key={k} className="ui-btn small" disabled title={t('git.notInOrca')}>
      {t(k)}
    </button>
  ))
}
