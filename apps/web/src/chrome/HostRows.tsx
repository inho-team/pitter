import { PromptCacheTimer } from './PromptCacheTimer.js'
import { ProjectMark } from '../chrome/ProjectMark.js'
import { formatDateTime, type AgentSummary, type HostSummary, type TreeRepo, type TreeTerminal } from '@pitter/protocol'
import { type ReactNode } from 'react'
import { ChevronDown, DefaultBranchIcon, PlusIcon, StarIcon, WorktreeIcon } from '../theme/icons.js'
import { spaceOpener } from './AgentsPanel.js'
import { Guides, navRow, under, type Guide } from './tree-parts.js'
import { relativeTime } from '../git/CommitGraph.js'
import { groupRepos, worktreeStatus, type RepoNode, type WorktreeNode } from './worktree-lineage.js'
import type { SpacesTreeModel } from './use-spaces-tree.js'
import { CardGroups, StatusDot } from './CardGroups.js'
import { AgentRow, TerminalRow, HostState } from './TreeRows.js'

/** 줄 오른쪽 끝의 작은 단추. */
const rowButton = {
  width: 22,
  height: 22,
  marginRight: 4,
  flex: 'none',
  borderRadius: 5,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  color: 'var(--muted)',
} as const

const ellipsis = { minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } as const

const Chevron = ({ open }: { open: boolean }) => (
  <ChevronDown
    size={10}
    stroke={3}
    style={{ color: 'var(--muted)', transform: open ? 'rotate(0deg)' : 'rotate(-90deg)', transition: 'transform .15s' }}
  />
)

type HostTree = ReturnType<typeof hostTree>
export function hostRows(model: SpacesTreeModel, { host, list, activity, pinned }: SpacesTreeModel['rows'][number]) {
  const { t, searching, closed, toggle, now, sort } = model
  if (searching && !list.length && !pinned.length) return null
  const pinnedKey = 'p:' + host.id
  const pinnedOpen = !closed.has(pinnedKey)
  const hostKey = `h:${host.id}`
  const open = !closed.has(hostKey)
  const tree = hostTree(model, host, activity)
  const { agentRow, strays } = tree
  const repositories = sort === 'status' ? list.filter((n) => n.repo.kind === 'krill') : list
  const repoRows = (node: RepoNode) => repositoryRows(tree, node)
  return (
    <div key={host.id} data-kind="host" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <button
        className="row"
        {...navRow(0, { key: hostKey, open })}
        aria-expanded={open}
        onClick={() => toggle(hostKey)}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '8px',
          textAlign: 'left',
        }}
      >
        <Chevron open={open} />
        <span className="lbl" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {host.name}
        </span>
        <HostState host={host} now={now} />
      </button>
      {open && (
        <CardGroups
          {...{ sort, pinned, pinnedKey, pinnedOpen, toggle, list }}
          worktreeRows={(node, home, level, guide) => worktreeRows(tree, node, home, level, guide)}
        />
      )}
      {open &&
        groupRepos(repositories).map(({ group, repos: nodes }) => {
          if (!group) return nodes.map(repoRows)
          const groupKey = `g:${host.id}:${group.id}`
          const groupOpen = !closed.has(groupKey)
          return (
            <div
              key={groupKey}
              role="group"
              aria-label={group.name}
              data-kind="group"
              style={{ display: 'flex', flexDirection: 'column', gap: 2 }}
            >
              <button
                className="row"
                {...navRow(1, { key: groupKey, open: groupOpen })}
                aria-expanded={groupOpen}
                title={group.name}
                onClick={() => toggle(groupKey)}
                style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', textAlign: 'left' }}
              >
                <Chevron open={groupOpen} />
                <span
                  style={{
                    ...ellipsis,
                    fontSize: 'calc(var(--app-size, 13px) - 1px)',
                    fontWeight: 600,
                    color: 'var(--text4)',
                  }}
                >
                  {group.name}
                </span>
                <span
                  className="mono"
                  style={{ marginLeft: 'auto', flex: 'none', fontSize: 11, color: 'var(--muted)' }}
                >
                  {t('space.repos', { count: nodes.length })}
                </span>
              </button>
              {groupOpen && (
                <div
                  style={{
                    marginLeft: 12,
                    borderLeft: '1px solid var(--line)',
                    paddingLeft: 4,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 2,
                  }}
                >
                  {nodes.map(repoRows)}
                </div>
              )}
            </div>
          )
        })}
      {!searching && open && strays.length > 0 && (
        <div role="group" aria-label={t('space.strays')}>
          <div className="lbl" style={{ padding: 8 }}>
            {t('space.strays')}
          </div>
          {strays.map((s, i) => agentRow(s, 1, { rails: [], last: i === strays.length - 1 }))}
        </div>
      )}
    </div>
  )
}

function hostTree(model: SpacesTreeModel, host: HostSummary, activity: SpacesTreeModel['rows'][number]['activity']) {
  const { trees, agents, spaces, onOpenAgent, onSpace } = model
  const repos = trees[host.id] ?? []
  const here = agents[host.id] ?? []
  const worktrees = repos.flatMap((r) => r.worktrees)
  const known = new Set(worktrees.map((w) => w.id))
  const terminals = new Set(worktrees.flatMap((w) => w.terminals.map((x) => x.id)))
  // 터미널에서 도는 에이전트는 그 터미널 줄에 상태를 보인다.
  const terminalAgents = new Map(here.filter((a) => a.terminalId).map((a) => [a.terminalId, a]))
  const byWorkspace = new Map<string, AgentSummary[]>()
  for (const a of here) {
    const group = byWorkspace.get(a.worktreeId)
    if (group) group.push(a)
    else byWorkspace.set(a.worktreeId, [a])
  }
  const inTerminal = (term: TreeTerminal) => terminalAgents.get(term.id)
  // 목록에 없는 워크트리의 세션도 열 수 있어야 한다. 트리를 받기 전에는 판단하지 않는다.
  const strays = trees[host.id]
    ? here.filter((s) => !s.hidden && (s.terminalId ? !terminals.has(s.terminalId) : !known.has(s.worktreeId)))
    : []
  const agentRow = (s: AgentSummary, level: number, guide: Guide) => (
    <AgentRow
      key={s.sessionId}
      s={s}
      level={level}
      guide={guide}
      onOpen={() => onOpenAgent?.(s.hostId, s.sessionId)}
      {...spaceOpener(spaces, s, onSpace)}
    />
  )
  return { ...model, host, activity, here, byWorkspace, inTerminal, strays, agentRow }
}

function repositoryRows(model: HostTree, { repo, roots, moved }: RepoNode) {
  const { onOpenTerminal, onNewWorktree, t, closed, toggle, host, inTerminal } = model
  const repoKey = `r:${host.id}:${repo.id}`
  const repoOpen = !closed.has(repoKey)
  const level = repo.group ? 2 : 1
  // 워크트리를 찾지 못한 Pitter 데몬 터미널 묶음이다. 터미널만 보인다.
  const krill = repo.kind === 'krill'
  const projectMenu =
    !krill && model.onProjectMenu
      ? (x: number, y: number, keyboard = false) =>
          model.onProjectMenu?.(
            { hostId: host.id, hostName: host.name, repoId: repo.id, repoName: repo.name },
            x,
            y,
            keyboard,
          )
      : undefined
  const loose = krill ? repo.worktrees.flatMap((w) => w.terminals) : []
  return (
    <div key={repo.id} data-kind="repo" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <div className="row" style={{ display: 'flex', alignItems: 'center' }}>
        <button
          {...navRow(level, { key: repoKey, open: repoOpen })}
          aria-expanded={repoOpen}
          onContextMenu={(e) => {
            if (!projectMenu) return
            e.preventDefault()
            projectMenu(e.clientX, e.clientY)
          }}
          onKeyDown={(e) => {
            if (!projectMenu || !(e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) return
            e.preventDefault()
            const box = e.currentTarget.getBoundingClientRect()
            projectMenu(box.left, box.bottom, true)
          }}
          onClick={() => toggle(repoKey)}
          style={{
            flex: 1,
            minWidth: 0,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '7px 8px',
            textAlign: 'left',
          }}
        >
          <Chevron open={repoOpen} />
          <ProjectMark
            icon={repo.repoIcon}
            name={krill ? t('space.pitterTerminals') : repo.name}
            color={repo.badgeColor}
            size={17}
          />
          <span style={{ minWidth: 0, display: 'flex', flexDirection: 'column' }}>
            <span style={{ ...ellipsis, fontWeight: 600 }}>{krill ? t('space.pitterTerminals') : repo.name}</span>
            {moved.length > 0 && (
              <span
                title={t('space.movedHint', { names: moved.map((w) => w.displayName).join(', ') })}
                style={{ ...ellipsis, fontSize: 11, color: 'var(--muted)' }}
              >
                {t('space.moved', { count: moved.length })}
              </span>
            )}
          </span>
          {!krill && (
            <span className="mono" style={{ marginLeft: 'auto', flex: 'none', fontSize: 11, color: 'var(--muted)' }}>
              {t('space.trees', { count: repo.worktrees.length })}
            </span>
          )}
        </button>
        {!krill && !repo.folderOnly && onNewWorktree && (
          <button
            className="hover-plus"
            aria-label={t('wt.newIn', { repo: repo.name })}
            title={t('wt.new')}
            disabled={host.state !== 'connected'}
            onClick={() => onNewWorktree({ hostId: host.id, repoId: repo.id, repoName: repo.name })}
            style={rowButton}
          >
            <PlusIcon size={13} />
          </button>
        )}
      </div>
      {repoOpen &&
        loose.map((term, i) => (
          <TerminalRow
            key={term.id}
            term={term}
            agent={inTerminal(term)}
            level={level + 1}
            guide={{ rails: [], last: i === loose.length - 1 }}
            onOpen={() => onOpenTerminal(host.id, term.id, term.title)}
          />
        ))}
      {repoOpen &&
        roots.map((n, i) => worktreeRows(model, n, repo, level + 1, { rails: [], last: i === roots.length - 1 }))}
    </div>
  )
}

function worktreeRows(
  model: HostTree,
  node: WorktreeNode,
  home: TreeRepo | undefined,
  level: number,
  guide: Guide,
): ReactNode {
  const {
    selected,
    onSelectWorktree,
    onOpenTerminal,
    onNewTerminal,
    onWorktreeMenu,
    t,
    closed,
    toggle,
    menu,
    host,
    byWorkspace,
    inTerminal,
    agentRow,
  } = model
  const { wt, repo, children } = node
  const isSel = selected?.hostId === host.id && selected.worktreeId === wt.id
  const ref = { hostId: host.id, worktreeId: wt.id }
  const local = byWorkspace.get(wt.id) ?? []
  const sessions = local.filter((s) => !s.terminalId)
  const foldKey = (home ? 'w:' : 'pw:') + host.id + ':' + wt.id
  const unfolded = !closed.has(foldKey)
  const shown = unfolded ? children : []
  const count = sessions.length + wt.terminals.length + shown.length
  const inner = (i: number): Guide => ({ rails: under(guide), last: i === count - 1 })
  const label = t('space.children', { count: children.length })
  return (
    <div key={wt.id} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <div
        className="row"
        data-kind="worktree"
        data-selected={isSel}
        {...(onWorktreeMenu &&
          host.state === 'connected' && {
            'data-host': host.id,
            'data-worktree': wt.id,
            'data-name': wt.displayName,
            ...menu,
          })}
        style={{
          WebkitTouchCallout: 'none',
          display: 'flex',
          alignItems: 'center',
          background: isSel ? 'var(--active)' : undefined,
        }}
      >
        <Guides {...guide} />
        <button
          {...navRow(level, children.length > 0 ? { key: foldKey, open: unfolded } : undefined)}
          title={[host.name, repo.name, wt.displayName, wt.branch !== wt.displayName ? wt.branch : null]
            .filter(Boolean)
            .join(' / ')}
          onKeyDown={(e) => {
            if (host.state === 'connected' && (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) {
              e.preventDefault()
              const b = e.currentTarget.getBoundingClientRect()
              onWorktreeMenu?.({ ...ref, name: wt.displayName }, b.left, b.bottom, true)
            }
          }}
          aria-current={isSel || undefined}
          onClick={() => onSelectWorktree(ref)}
          style={{
            flex: 1,
            minWidth: 0,
            display: 'flex',
            alignItems: 'center',
            gap: 7,
            height: 36,
            padding: '0 6px 0 2px',
            textAlign: 'left',
          }}
        >
          {worktreeLabel(model, node, home, unfolded, local)}
        </button>
        {children.length > 0 && (
          <button
            aria-expanded={unfolded}
            aria-label={t('space.childrenOf', { name: wt.displayName, count: children.length })}
            title={t(unfolded ? 'space.fold' : 'space.unfold')}
            onClick={() => toggle(foldKey)}
            style={{
              flex: 'none',
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              height: 24,
              padding: '0 6px',
              marginRight: 2,
              borderRadius: 5,
              fontSize: 11,
              color: 'var(--text4)',
            }}
          >
            <Chevron open={unfolded} />
            {label}
          </button>
        )}
        <button
          className="hover-plus"
          aria-label={t('host.newTerminal')}
          title={t('host.newTerminal')}
          onClick={() => onNewTerminal(ref)}
          style={rowButton}
        >
          <PlusIcon size={13} />
        </button>
      </div>
      {sessions.map((s, i) => agentRow(s, level + 1, inner(i)))}
      {wt.terminals.map((term, i) => (
        <TerminalRow
          key={term.id}
          term={term}
          agent={inTerminal(term)}
          level={level + 1}
          guide={inner(sessions.length + i)}
          onOpen={() => onOpenTerminal(host.id, term.id, term.title)}
        />
      ))}
      {shown.map((c, i) => worktreeRows(model, c, home, level + 1, inner(sessions.length + wt.terminals.length + i)))}
    </div>
  )
}

function worktreeLabel(
  model: HostTree,
  node: WorktreeNode,
  home: TreeRepo | undefined,
  unfolded: boolean,
  local: AgentSummary[],
) {
  const { t, lang, activity, here } = model
  const { wt, repo } = node
  const status = worktreeStatus(node, unfolded ? local : here, !unfolded)
  const stamp = activity.get(wt.id)
  return (
    <>
      {wt.isMain ? (
        <DefaultBranchIcon size={13} stroke={2.2} color="var(--accent)" data-icon="default-branch" />
      ) : (
        <WorktreeIcon size={13} style={{ color: 'var(--muted)' }} data-icon="worktree" />
      )}
      {repo !== home && (
        <span
          data-repo-tag
          style={{
            ...ellipsis,
            flex: '0 1 auto',
            maxWidth: '45%',
            padding: '0 5px',
            borderRadius: 4,
            fontSize: 10.5,
            lineHeight: '16px',
            background: 'var(--taggray)',
            color: 'var(--text4)',
          }}
        >
          {repo.name}
        </span>
      )}
      <span
        style={{
          ...ellipsis,
          flex: '0 1 auto',
          fontSize: 'calc(var(--app-size, 13px) - 0.5px)',
          fontWeight: wt.isMain ? 600 : 400,
          color: wt.isMain ? 'var(--text)' : 'var(--text3)',
        }}
      >
        {wt.displayName}
      </span>
      {wt.pinned && (
        <span
          role="img"
          aria-label={t('space.pinned')}
          title={t('space.pinned')}
          style={{ display: 'flex', flex: 'none', color: 'var(--accent)' }}
        >
          <StarIcon size={11} />
        </span>
      )}
      {local.length > 0 && <PromptCacheTimer sessions={local} />}
      {status ? <StatusDot status={status} /> : null}
      {stamp && stamp > 1e12 && stamp < 8.64e15 ? (
        <time aria-hidden className="work-age" title={formatDateTime(stamp, lang)}>
          {relativeTime(t, stamp)}
        </time>
      ) : null}
      {wt.isMain && (
        <span style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--muted)', flex: 'none' }}>
          {t('space.default')}
        </span>
      )}
    </>
  )
}
