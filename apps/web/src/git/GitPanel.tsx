import { BranchToolbar, chip } from './BranchToolbar.js'
import { type GitPanelProps, useGitPanelBody, type GitPanelBodyModel } from './use-git-panel-body.js'
import { ChangeGroups, ChangeViewMode } from './ChangeList.js'
import { useState, type ReactNode } from 'react'
import { BranchCompare, ChangesTabs } from './BranchCompare.js'
import { ChangeRow } from './ChangeRow.js'
import { DiscardDialog } from './DiscardDialog.js'
import { CommitDraftControl } from './CommitDraftControl.js'
import { CommitGraph } from './CommitGraph.js'

/** 커밋 메시지 칸의 id. */
export const COMMIT_FIELD = 'git-commit-message'

/** 데스크톱 Git 패널. 워크트리가 바뀌면 결과 줄을 새로 시작한다. 커밋 메시지는 워크트리마다 따로 남는다. */
export function GitPanel(props: GitPanelProps) {
  const key = props.worktree ? `${props.worktree.hostId}\u0000${props.worktree.worktreeId}` : 'none'
  return <GitPanelBody key={key} {...props} />
}

/** 시안 4.4절 ①–⑥. 본문 padding 16, 세로 간격 14. */
function GitPanelBody(props: GitPanelProps) {
  const model = useGitPanelBody(props)
  if (typeof model === 'string') return <Hint text={model} />
  const { conflict, touch, git, result, busy, run } = model
  return (
    <div
      data-panel="git"
      style={{ padding: touch ? 16 : 12, display: 'flex', flexDirection: 'column', gap: touch ? 14 : 10 }}
    >
      {/* ① 브랜치·Pull·Push */}
      <BranchToolbar model={model} />
      {conflict?.({ git, run, busy })}
      {result && (
        <div style={{ fontSize: 11.5, color: result.warn ? 'var(--hash)' : 'var(--green)' }}>
          {result.warn ? '! ' : '✓ '}
          {result.text}
        </div>
      )}
      {/* ⑥ 변경·커밋 */}
      {changeList(model)}
      {commitHistory(model)}
    </div>
  )
}

function changeList(model: GitPanelBodyModel) {
  const {
    client,
    worktree,
    notify,
    onOpenDiff,
    touch,
    t,
    git,
    busy,
    discarding,
    setDiscarding,
    compare,
    setCompare,
    status,
    branches,
    run,
    staged,
  } = model
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <div style={{ flex: 1 }}>
          <ChangesTabs compare={compare} onChange={setCompare} touch={touch} />
        </div>
        <ChangeViewMode touch={touch} />
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
        <CommitForm model={model} />
        {model.review?.(git)}
      </div>
      {compare && (
        <BranchCompare
          client={client}
          worktree={worktree}
          head={status.head}
          upstream={status.hasUpstream ? status.upstreamName : undefined}
          upstreamOid={status.upstreamOid}
          branches={branches ?? []}
          uncommitted={status.changes.length}
          touch={touch}
          onOpen={onOpenDiff}
        />
      )}
      {!compare && (
        <div style={{ display: 'flex', alignItems: 'center', fontSize: 11, color: 'var(--muted)' }}>
          <span>
            {status.changes.length
              ? t('git.changes', { n: status.changes.length, staged: staged.length })
              : t('git.noChanges')}
          </span>
          <span style={{ flex: 1 }} />
          {status.changes.length > 0 && (
            <button
              style={{ minHeight: touch ? 44 : 24, marginRight: 8, fontSize: 11, color: 'var(--muted)' }}
              onClick={() => setDiscarding({})}
            >
              {t('discard.open')}
            </button>
          )}
          {staged.length > 0 ? (
            <button
              disabled={busy}
              style={{ minHeight: touch ? 44 : 24, fontSize: 11, color: 'var(--muted)' }}
              onClick={() => void run({ op: 'unstage', paths: staged.map((c) => c.path) })}
            >
              {t('git.unstageAll')}
            </button>
          ) : null}
        </div>
      )}
      {!compare && status.incomplete && (
        <div role="note" style={{ fontSize: 11.5, lineHeight: 1.45, color: 'var(--hash)' }}>
          {t('git.incomplete')}
        </div>
      )}
      {!compare && status.changes.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <ChangeGroups changes={status.changes} touch={touch}>
            {(c, tree) => {
              const on = c.area === 'staged'
              const toggle = () => void run({ op: on ? 'unstage' : 'stage', paths: [c.path] })
              return (
                <ChangeRow
                  key={`${c.area}:${c.path}`}
                  tree={tree}
                  change={c}
                  touch={touch}
                  lead={
                    <input
                      type="checkbox"
                      aria-label={c.path}
                      checked={on}
                      disabled={busy || !!c.conflict}
                      onChange={toggle}
                    />
                  }
                  busy={busy}
                  onToggle={c.conflict ? undefined : toggle}
                  onOpen={() => onOpenDiff(c.path, { staged: on })}
                  onDiscard={c.conflict ? undefined : () => setDiscarding({ first: c })}
                />
              )
            }}
          </ChangeGroups>
        </div>
      )}
      {discarding && (
        <DiscardDialog
          client={client}
          worktree={worktree}
          first={discarding.first}
          phone={touch}
          notify={notify}
          onDone={git.refresh}
          onClose={() => setDiscarding(undefined)}
        />
      )}
    </>
  )
}

function CommitForm({ model }: { model: GitPanelBodyModel }) {
  const { conflict, touch, t, message, setMessage, description, busy, staged, conflicts, doCommit } = model
  const { stageable, run } = model
  const [expanded, setExpanded] = useState(!!description)
  const disabled = busy || conflicts || !message.trim() || !staged.length
  const offerStage = !staged.length && !!stageable.length
  const height = touch ? 44 : 34
  const button = { ...chip, height, padding: '0 6px' }
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr)', gap: 4 }}>
      <div style={{ display: 'flex', gap: 4 }}>
        <input
          id={COMMIT_FIELD}
          aria-label={t('git.commitMessage')}
          placeholder={t('git.commitMessage')}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          style={{
            flex: 1,
            minWidth: 0,
            height,
            padding: '0 6px',
            borderRadius: 6,
            border: '1px solid var(--line2)',
            background: 'var(--bg)',
            color: 'var(--text)',
            // 16보다 작으면 iOS가 초점에 화면을 확대한다.
            fontSize: touch ? 16 : 12,
          }}
        />

        {offerStage && (
          <button style={button} disabled={busy} onClick={() => void run({ op: 'stage', paths: stageable })}>
            {t('git.stageAll')}
          </button>
        )}
        <button
          disabled={disabled}
          onClick={() => void doCommit(false)}
          style={{
            ...button,
            fontWeight: 600,
            ...(!disabled && { background: 'var(--accent-fill)', color: 'var(--accent-on)' }),
          }}
        >
          {t('git.commit')}
        </button>
        {!offerStage && (
          <button style={button} disabled={disabled} onClick={() => void doCommit(true)}>
            {t('git.commitPush')}
          </button>
        )}
      </div>
      <button
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
        style={{ justifySelf: 'start', minHeight: touch ? 44 : 20, fontSize: 11, color: 'var(--muted)' }}
      >
        {expanded ? '▾' : '▸'} {t('git.details')}
        {description && !expanded ? ' •' : ''}
      </button>
      {expanded && <CommitDetails model={model} />}
      {conflicts && (
        <div style={{ fontSize: 11.5, color: 'var(--redtext)' }}>
          {t(conflict ? 'git.conflicts' : 'git.conflictsPhone')}
        </div>
      )}
    </div>
  )
}

function CommitDetails({ model }: { model: GitPanelBodyModel }) {
  const {
    client,
    worktree,
    touch,
    t,
    message,
    setMessage,
    description,
    setDescription,
    busy,
    status,
    staged,
    conflicts,
  } = model
  return (
    <>
      <CommitDraftControl
        key={JSON.stringify([status.head, status.branch, staged])}
        field={COMMIT_FIELD}
        git={client.git}
        worktree={worktree}
        disabled={busy || conflicts || !staged.length || !!status.incomplete}
        hasText={!!(message || description)}
        touch={!!touch}
        apply={(title, body) => {
          setMessage(title)
          setDescription(body)
        }}
      />
      <textarea
        rows={2}
        placeholder={t('git.description')}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        style={{
          boxSizing: 'border-box',
          width: '100%',
          padding: '4px 6px',
          borderRadius: 6,
          border: '1px solid var(--line2)',
          background: 'var(--bg)',
          color: 'var(--text)',
          fontSize: touch ? 16 : 12,
          lineHeight: 1.5,
          resize: 'vertical',
          fontFamily: 'inherit',
        }}
      />
    </>
  )
}

function commitHistory(model: GitPanelBodyModel) {
  const { touch, t, selected, setSelected, status, history, run, branchName, commit, remoteRef } = model
  return (
    <>
      {/* ③ 커밋 그래프 머리 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ fontSize: 12, fontWeight: 600 }}>{t('git.graph')}</span>
        <span style={{ flex: 1 }} />
        <span className="mono" style={{ fontSize: 11, color: 'var(--muted)' }}>
          {t('git.allBranches')} ▾
        </span>
      </div>
      {/* ④ 커밋 그래프 */}
      {history && (
        <CommitGraph
          commits={history.commits}
          unpushed={status.ahead}
          selected={selected}
          onSelect={setSelected}
          {...(touch ? { rowHeight: 44 } : {})}
        />
      )}
      {/* ⑤ 선택 커밋 카드 */}
      <div
        style={{
          borderRadius: 8,
          border: '1px solid var(--line2)',
          background: 'var(--surface)',
          padding: 12,
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
      >
        <div style={{ fontSize: 11.5, display: 'flex', gap: 6, minWidth: 0 }}>
          {commit ? (
            <>
              <span className="mono" style={{ color: 'var(--hash)', flex: 'none' }}>
                {commit.shortId}
              </span>
              <span
                style={{ color: 'var(--text3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
              >
                {commit.subject}
              </span>
            </>
          ) : (
            <span style={{ color: 'var(--muted)' }}>{t('git.pickCommit')}</span>
          )}
        </div>
        {commit && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <Chip
              label={t('git.checkout')}
              tip={t('git.checkoutTip')}
              onClick={() => void run({ op: 'checkout', commitId: commit.id })}
            />
            <Chip
              label={t('git.cherryPick')}
              tip={t('git.cherryPickTip', { branch: branchName })}
              onClick={() => void run({ op: 'cherryPick', commitId: commit.id })}
            />
            <Chip
              label={t('git.rebaseHere')}
              tip={remoteRef ? t('git.rebaseHereTip', { base: remoteRef }) : t('git.rebaseNeedsRemote')}
              onClick={remoteRef ? () => void run({ op: 'rebaseOnto', base: remoteRef }) : undefined}
            />
            <Chip
              label={t('git.revert')}
              tip={t('git.revertTip')}
              onClick={() => void run({ op: 'revert', commitId: commit.id })}
            />
            <Chip
              label={t('git.createBranch')}
              tip={t('git.createBranchTip')}
              onClick={() => {
                const name = `branch-${commit.shortId}`
                void run({ op: 'createBranch', name, startPoint: commit.id })
              }}
            />
            <Chip label={t('git.tag')} tip={t('git.notInOrca')} />
            <Chip label={t('git.reset')} tip={t('git.notInOrca')} />
          </div>
        )}
      </div>
    </>
  )
}

export { resultLine, type GitPanelProps } from './use-git-panel-body.js'

function Chip({ label, tip, onClick }: { label: string; tip: string; onClick?: (() => void) | undefined }) {
  return (
    <button style={chip} title={tip} disabled={!onClick} onClick={onClick}>
      {label}
    </button>
  )
}

function Hint({ text }: { text: string }): ReactNode {
  return <div style={{ padding: 24, textAlign: 'center', fontSize: 12, color: 'var(--muted)' }}>{text}</div>
}
