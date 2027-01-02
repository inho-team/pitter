import type { HostSummary, ChannelSnapshot } from '@pitter/protocol'
import { pendingRequests, alertThread, type Thread } from '../chrome/pending-requests.js'
import { QuietHost } from '../chrome/QuietHost.js'
import { layers } from '../theme/layers.js'
import { ProjectMark } from '../chrome/ProjectMark.js'
import { CircleHelp } from 'lucide-react'
import { useMemo } from 'react'
import { usePitter, type PitterStore, type WorktreeRef } from '../api/store.js'
import { SpaceList } from '../browser/SpaceList.js'
import { useI18n } from '../i18n/index.js'
import {
  AgentIcon,
  KanbanIcon,
  BranchIcon,
  DefaultBranchIcon,
  FileIcon,
  GearIcon,
  LayersIcon,
  PlusIcon,
  TerminalIcon,
  TicketsIcon,
  WorktreeIcon,
} from '../theme/icons.js'
import type { RepoAt } from '../worktree/NewWorktreeDialog.js'
import type { WorktreeAt } from '../worktree/RemoveWorktreeDialog.js'
import { useLongPress } from '../theme/long-press.js'
import { IconButton, SessionRow, SessionDots } from './parts.js'

type Props = {
  inbox?: { data: ChannelSnapshot; visit(thread: Thread): void; process(): void } | undefined
  store: PitterStore
  /** 세션을 열었다(세션 화면으로 간다). */
  onOpen(): void
  /** 워크트리에 새 탭(시트)을 연다. */
  onNewTab(ref: WorktreeRef): void
  /** 저장소에 새 워크트리를 만든다. */
  onNewWorktree?(at: RepoAt): void
  /** 워크트리 줄을 길게 눌렀다. 본 워크트리에서는 부르지 않는다. */
  onRemoveWorktree?(at: WorktreeAt): void
  onSettings(): void
  /** 고른 워크트리의 변경 수(Git 버튼 배지). */
  gitChanges?: number
  onGit?(): void
  /** 고른 워크트리의 파일 탐색. */
  onFiles?(): void
  /** 하단 탭 이동. */
  onTab?(tab: MobileTab): void
}

export type MobileTab = 'teams' | 'tickets' | 'spaces'

/** 모바일 Spaces 탭 화면(5.0.1·5.6절): 도움 필요·진행 중 묶음 → 기기 → 저장소 카드 → 워크트리 → 세션. */
export function SpacesScreen(props: Props) {
  const { store, onOpen, onNewTab, onNewWorktree, onRemoveWorktree, onTab } = props
  const { t } = useI18n()
  const hosts = usePitter(store, (s) => s.hosts)
  const trees = usePitter(store, (s) => s.trees)
  const agents = usePitter(store, (s) => s.agents)
  const press = useLongPress((_x, _y, el) => {
    const { host = '', worktree = '', name = '' } = el.dataset
    onRemoveWorktree?.({ hostId: host, worktreeId: worktree, name })
  })
  const attach = (hostId: string, sessionId: string) => {
    store.attachAgent(hostId, sessionId)
    onOpen()
  }

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', position: 'relative' }}>
      <SpaceHeader {...props} gitChanges={props.gitChanges ?? 0} />
      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          padding: '0 20px calc(108px + env(safe-area-inset-bottom))',
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
        }}
      >
        <SessionGroups inbox={props.inbox} store={store} onOpen={onOpen} attach={attach} agents={agents} />
        {hosts.length === 0 && <p style={{ margin: 0, color: 'var(--muted)' }}>{t('mobile.noHosts')}</p>}
        {hosts.map((host) => (
          <section
            key={host.id}
            data-kind="host"
            style={{ flex: 'none', paddingBlock: 6, display: 'flex', flexDirection: 'column', gap: 6 }}
          >
            <div className="lbl" style={{ display: 'flex', gap: 8 }}>
              {host.name}
              {host.state !== 'connected' && <HostStatus host={host} />}
            </div>
            {(trees[host.id] ?? []).map((repo) => (
              <div key={repo.id} data-kind="repo" style={{ ...card, marginBottom: 6 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 14 }}>
                  <ProjectMark
                    icon={repo.repoIcon}
                    name={repo.kind === 'krill' ? t('space.pitterTerminals') : repo.name}
                    color={repo.badgeColor}
                    size={28}
                  />
                  <span style={{ flex: 1, minWidth: 0, fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' }}>
                    {repo.kind === 'krill' ? t('space.pitterTerminals') : repo.name}
                  </span>
                  {repo.kind !== 'krill' && onNewWorktree && (
                    <IconButton
                      label={t('wt.newIn', { repo: repo.name })}
                      disabled={host.state !== 'connected'}
                      onClick={() => onNewWorktree({ hostId: host.id, repoId: repo.id, repoName: repo.name })}
                      style={{ margin: '-8px -14px -8px 0', color: 'var(--text4)' }}
                    >
                      <PlusIcon size={16} />
                    </IconButton>
                  )}
                </div>
                {repo.worktrees.map((wt) => {
                  const ref = { hostId: host.id, worktreeId: wt.id }
                  const here = agents[host.id] ?? []
                  // 터미널에서 도는 에이전트는 아래 터미널 줄에 점으로 보인다.
                  const sessions = here.filter((s) => s.worktreeId === wt.id && !s.terminalId)
                  return (
                    <div key={wt.id} data-kind="worktree">
                      {repo.kind !== 'krill' && (
                        <div style={{ display: 'flex', alignItems: 'center', borderTop: '1px solid var(--line)' }}>
                          <span
                            {...(!wt.isMain &&
                              onRemoveWorktree &&
                              host.state === 'connected' && {
                                'data-host': host.id,
                                'data-worktree': wt.id,
                                'data-name': wt.displayName,
                                ...press,
                              })}
                            style={{
                              userSelect: 'none',
                              WebkitUserSelect: 'none',
                              WebkitTouchCallout: 'none',
                              flex: 1,
                              minWidth: 0,
                              height: 46,
                              padding: '0 0 0 14px',
                              display: 'flex',
                              alignItems: 'center',
                              gap: 8,
                            }}
                          >
                            {wt.isMain ? <DefaultBranchIcon size={15} /> : <WorktreeIcon size={15} />}
                            <span
                              className="mono"
                              style={{
                                fontSize: 12.5,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                                fontWeight: wt.isMain ? 600 : 400,
                              }}
                            >
                              {wt.displayName}
                            </span>
                          </span>
                          <IconButton
                            label={t('mobile.newTab')}
                            onClick={() => {
                              store.selectWorktree(ref)
                              onNewTab(ref)
                            }}
                            style={{ color: 'var(--text4)' }}
                          >
                            <PlusIcon size={16} />
                          </IconButton>
                        </div>
                      )}
                      {wt.terminals.map((term) => (
                        <button
                          key={term.id}
                          data-terminal-id={term.id}
                          data-ended={term.ended}
                          title={term.ended && t('term.endedTip')}
                          onClick={() => {
                            if (repo.kind !== 'krill') store.selectWorktree(ref)
                            store.attachTerminal(host.id, term.id, term.title || 'zsh')
                            onOpen()
                          }}
                          style={{
                            width: '100%',
                            height: 44,
                            padding: '0 14px 0 37px',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 10,
                            textAlign: 'left',
                            borderTop: '1px solid var(--line)',
                            color: 'var(--text2)',
                            opacity: term.ended ? 0.55 : undefined,
                          }}
                        >
                          <TerminalIcon size={15} />
                          <span
                            style={{
                              flex: 1,
                              minWidth: 0,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {term.title || 'zsh'}
                          </span>
                          <SessionDots s={here.find((s) => s.terminalId === term.id)} />
                        </button>
                      ))}
                      {sessions.map((s) => (
                        <SessionRow key={s.sessionId} s={s} indent={23} onClick={() => attach(host.id, s.sessionId)} />
                      ))}
                    </div>
                  )
                })}
              </div>
            ))}
          </section>
        ))}
      </div>
      <BottomTabs active="spaces" onTab={(tab) => (onTab ? onTab(tab) : store.notify(new Error(t('next.title'))))} />
    </div>
  )
}

const rows = { padding: '4px 10px' } as const
const card = {
  borderRadius: 14,
  background: 'var(--surface)',
  border: '1px solid var(--line)',
  overflow: 'hidden',
} as const

type Snapshot = ReturnType<PitterStore['get']>
function mobileRequests(
  inbox: NonNullable<Props['inbox']>,
  store: PitterStore,
  approvals: Snapshot['approvals'],
  runs: Snapshot['runs'],
  review: string,
  waiting: string,
) {
  const { requests, decisions, threads } = pendingRequests(inbox.data, approvals, runs)
  return [
    ...requests.map((a) => ({
      key: 'approve' + a.id,
      title: review + ' · ' + a.summary,
      open: () => {
        const thread = alertThread(inbox.data, { approvalId: a.id }, approvals)
        if (thread) inbox.visit(thread)
        store.selectApproval(a.id)
      },
    })),
    ...decisions.map((r) => ({
      key: 'run' + r.id,
      title: r.need?.prompt || waiting,
      open: () => {
        const thread = alertThread(inbox.data, { run: r.id })
        if (thread) inbox.visit(thread)
        else {
          store.selectProcess(r.workflowId, r.id)
          inbox.process()
        }
      },
    })),
    ...threads.map((m) => ({ key: 'thread' + m.id, title: m.name + ' · ' + m.text, open: () => inbox.visit(m) })),
  ]
}

function SessionGroups({
  inbox,
  store,
  onOpen,
  attach,
  agents,
}: Pick<Props, 'store' | 'onOpen' | 'inbox'> & {
  attach: (host: string, id: string) => void
  agents: ReturnType<PitterStore['get']>['agents']
}) {
  const { t } = useI18n()
  const all = useMemo(
    () =>
      Object.values(agents)
        .flat()
        .filter((s) => !s.hidden),
    [agents],
  )
  const approvals = usePitter(store, (s) => s.approvals)
  const runs = usePitter(store, (s) => s.runs)
  const extra = inbox ? mobileRequests(inbox, store, approvals, runs, t('approval.review'), t('room.waiting')) : []
  const attention = all.filter((s) => s.status === 'attention')
  const working = all.filter((s) => s.status === 'working')
  const spaces = usePitter(store, (s) => s.browserSpaces)
  const waiting = spaces.filter((s) => s.state === 'waiting')
  const openSpace = (id: string) => {
    store.openSpace(id)
    onOpen()
  }
  return (
    <>
      {' '}
      {[
        {
          list: attention,
          spaces: waiting,
          extra,
          label: t('mobile.needsYou', { count: attention.length + waiting.length + extra.length }),
        },
        { list: working, spaces: [], label: t('mobile.inProgress', { count: working.length }) },
      ]
        .filter((g) => g.list.length + g.spaces.length + (g.extra?.length ?? 0) > 0)
        .map((g) => (
          <section key={g.label} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div className="lbl">{g.label}</div>
            <div style={card}>
              {g.extra?.map((item) => (
                <button
                  key={item.key}
                  onClick={item.open}
                  style={{
                    width: '100%',
                    minHeight: 44,
                    padding: '10px 14px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    textAlign: 'left',
                    borderTop: '1px solid var(--line)',
                  }}
                >
                  <CircleHelp size={17} aria-hidden="true" style={{ flex: 'none', color: 'var(--redtext)' }} />
                  <span style={{ flex: 1, minWidth: 0, fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' }}>
                    {item.title}
                  </span>
                  <span style={{ flex: 'none', fontSize: 12, color: 'var(--redtext)' }}>
                    {t('agent.status.attention')}
                  </span>
                </button>
              ))}
              {g.list.map((s) => (
                <SessionRow
                  key={JSON.stringify([s.hostId, s.sessionId])}
                  s={s}
                  strong={s.status === 'attention'}
                  onClick={() => {
                    const thread = inbox && s.status === 'attention' && alertThread(inbox.data, s)
                    if (thread && inbox) inbox.visit(thread)
                    else attach(s.hostId, s.sessionId)
                  }}
                />
              ))}
              {g.spaces.length > 0 && (
                <div style={rows}>
                  <SpaceList spaces={g.spaces} onOpen={openSpace} />
                </div>
              )}
            </div>
          </section>
        ))}
      {spaces.length > waiting.length && (
        <section
          role="group"
          aria-label={t('space.group')}
          style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
        >
          <div className="lbl">{t('space.group')}</div>
          <div style={{ ...card, ...rows }}>
            <SpaceList spaces={spaces.filter((s) => s.state !== 'waiting')} onOpen={openSpace} />
          </div>
        </section>
      )}
    </>
  )
}

/** 떠 있는 알약형 하단 탭(5.0.1절). */
export function BottomTabs({ active: current, onTab }: { active: MobileTab; onTab(tab: MobileTab): void }) {
  const { t } = useI18n()
  const items = [
    { id: 'teams' as const, label: t('mobile.teams'), icon: <AgentIcon size={22} stroke={1.8} /> },
    { id: 'tickets' as const, label: t('mobile.tickets'), icon: <TicketsIcon size={22} stroke={1.8} /> },
    { id: 'spaces' as const, label: t('mobile.spaces'), icon: <WorktreeIcon size={22} stroke={1.8} /> },
  ]
  return (
    <nav
      data-bottom-tabs
      style={{
        position: 'absolute',
        left: 16,
        right: 16,
        bottom: 16,
        zIndex: layers.dropdown,
        padding: 6,
        display: 'flex',
        gap: 4,
        borderRadius: 999,
        border: '1px solid var(--line2)',
        background: 'var(--menu)',
        boxShadow: 'var(--floating-shadow)',
      }}
    >
      {items.map((it) => {
        const active = it.id === current
        return (
          <button
            key={it.id}
            aria-current={active ? 'page' : undefined}
            onClick={active ? undefined : () => onTab(it.id)}
            style={{
              flex: 1,
              height: 52,
              borderRadius: 999,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 3,
              fontSize: 11,
              color: active ? 'var(--accent)' : 'var(--muted)',
              background: active ? 'var(--active)' : 'transparent',
            }}
          >
            {it.icon}
            {it.label}
          </button>
        )
      })}
    </nav>
  )
}

function SpaceHeader({
  store,
  onOpen,
  onSettings,
  onFiles,
  onGit,
  gitChanges,
}: {
  store: PitterStore
  onOpen(): void
  onSettings(): void
  onFiles?: Props['onFiles']
  onGit?: Props['onGit']
  gitChanges: number
}) {
  const { t } = useI18n()
  return (
    <div className="phone-heading">
      <h1 style={{ margin: 0, flex: 1, fontSize: 22, fontWeight: 600 }}>{t('mobile.spaces')}</h1>
      <IconButton
        caption
        label={t('studio.title')}
        onClick={() => {
          store.openView('studio', t('studio.title'))
          onOpen()
        }}
      >
        <LayersIcon size={20} />
      </IconButton>
      <IconButton
        caption
        label={t('panel.workBoard')}
        onClick={() => {
          store.openView('workBoard', t('panel.workBoard'))
          onOpen()
        }}
      >
        <KanbanIcon size={19} />
      </IconButton>
      {onFiles && (
        <IconButton caption label={t('right.files')} onClick={onFiles}>
          <FileIcon size={20} />
        </IconButton>
      )}
      {onGit && (
        <IconButton
          caption="Git"
          badge={gitChanges}
          label={t('git.badge', { n: gitChanges })}
          onClick={onGit}
          style={{ position: 'relative' }}
        >
          <BranchIcon size={20} />
        </IconButton>
      )}
      <IconButton caption label={t('mobile.settings')} onClick={onSettings}>
        <GearIcon size={19} />
      </IconButton>
    </div>
  )
}

function HostStatus({ host }: { host: HostSummary }) {
  const { t } = useI18n()
  if (host.alwaysOn === false) return <QuietHost host={host} />
  return (
    <span style={{ color: host.state === 'connecting' ? 'var(--hash)' : 'var(--redtext)' }}>
      {t(host.state === 'connecting' ? 'host.connecting' : 'host.disconnected')}
    </span>
  )
}
