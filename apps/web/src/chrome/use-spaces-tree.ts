import { useHiddenProjects, visibleProjects, type Project } from '../settings/hidden-projects.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import type { AgentSummary, BrowserSpaceView, HostSummary, TreeRepo } from '@pitter/protocol'
import { useEffect, useLayoutEffect, useRef, useMemo, useState, type ReactNode } from 'react'
import type { WorktreeRef } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import type { RepoAt } from '../worktree/NewWorktreeDialog.js'
import type { WorktreeAt } from '../worktree/RemoveWorktreeDialog.js'
import { useLongPress } from '../theme/long-press.js'
import { useClosedRows } from './tree-parts.js'
import { workspaceList, revealKeys, type SortOrder } from './workspace-list.js'

export class TreeMemory {
  query = ''
  sort: SortOrder = 'original'
  scroll = 0
  remember(query: string, sort: SortOrder) {
    this.query = query
    this.sort = sort
  }
  saveScroll(y: number) {
    this.scroll = y
  }
}

export type Props = {
  memory?: TreeMemory
  hosts: HostSummary[]
  /** 연결한 기기가 없을 때의 안내. 브라우저 공간은 기기 없이도 있을 수 있다. */
  empty?: ReactNode
  trees: Record<string, TreeRepo[]>
  agents?: Record<string, AgentSummary[]>
  /** 에이전트의 브라우저 공간(데스크톱 앱만). */
  spaces?: BrowserSpaceView[]
  selected: WorktreeRef | undefined
  onSelectWorktree(ref: WorktreeRef): void
  onOpenTerminal(hostId: string, terminalId: string, title: string): void
  onNewTerminal(ref: WorktreeRef): void
  /** 저장소에 새 워크트리를 만든다. */
  onNewWorktree?(at: RepoAt): void
  onProjectMenu?(project: Project, x: number, y: number, keyboard?: boolean): void
  /** 워크트리 줄의 문맥 메뉴. 본 워크트리에서는 부르지 않는다. */
  onWorktreeMenu?(at: WorktreeAt, x: number, y: number, keyboard?: boolean): void
  onOpenAgent?(hostId: string, sessionId: string): void
  onSpace?(spaceId: string): void
}

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [active])
  return now
}

export function useSpacesTree({
  memory,
  hosts,
  empty,
  trees,
  agents = {},
  spaces = [],
  selected,
  onSelectWorktree,
  onOpenTerminal,
  onNewTerminal,
  onProjectMenu,
  onNewWorktree,
  onWorktreeMenu,
  onOpenAgent,
  onSpace,
}: Props) {
  const { t, lang } = useI18n()
  const {
    settings: { pinnedWorktreePlacement: placement },
  } = usePitterSettings()
  const { closed: stored, toggle: toggleStored, change } = useClosedRows()
  const [query, setQuery] = useState(memory?.query ?? '')
  const [sort, setSort] = useState<SortOrder>(memory?.sort ?? 'original')
  const [sorting, setSorting] = useState(false)
  const [temporary, setTemporary] = useState(new Set<string>())
  const section = useRef<HTMLElement>(null)
  const previous = useRef(memory?.scroll ?? 0)
  const searching = !!query.trim()
  useEffect(() => {
    memory?.remember(query, sort)
  }, [memory, query, sort])
  const closed = searching ? temporary : stored
  const toggle = (k: string) => {
    if (!searching) return toggleStored(k)
    const next = new Set(temporary)
    if (!next.delete(k)) next.add(k)
    setTemporary(next)
  }
  const hidden = useHiddenProjects()
  const rows = useMemo(
    () =>
      hosts.map((host) => ({
        host,
        ...workspaceList(
          visibleProjects(trees[host.id] ?? [], host.id, hidden),
          agents[host.id] ?? [],
          host.name,
          query,
          sort,
          placement,
        ),
      })),
    [hosts, trees, agents, query, sort, placement, hidden],
  )
  const reveal = useRef(false)
  useLayoutEffect(() => {
    if (searching || !section.current) return
    if (reveal.current) {
      const current =
        section.current.querySelector<HTMLElement>('[data-kind=repo] [aria-current=true]') ??
        section.current.querySelector<HTMLElement>('[aria-current=true]')
      current?.focus()
      current?.scrollIntoView?.({ block: 'nearest' })
      previous.current = section.current.scrollTop
      reveal.current = false
    } else section.current.scrollTop = previous.current
  }, [searching, stored])
  const locate = () => {
    if (!selected) return
    setQuery('')
    change(revealKeys(selected.hostId, trees[selected.hostId] ?? [], selected.worktreeId, placement), false)
    reveal.current = true
  }
  const repoKeys = rows.flatMap(({ host, list, pinned }) => [
    ...(pinned.length ? ['p:' + host.id] : []),
    ...list.map((r) => 'r:' + host.id + ':' + r.repo.id),
  ])
  const allClosed = repoKeys.every((key) => closed.has(key))
  const foldLabel = t(allClosed ? 'panel.expand' : 'panel.collapse')
  const hasRecent = rows.some((r) => r.activity.size > 0)
  const menu = useLongPress((x, y, el) => {
    const { host = '', worktree = '', name = '' } = el.dataset
    onWorktreeMenu?.({ hostId: host, worktreeId: worktree, name }, x, y)
  })
  const now = useNow(hosts.some((h) => h.state === 'disconnected' && h.alwaysOn !== false))

  return {
    memory,
    hosts,
    empty,
    trees,
    agents,
    spaces,
    selected,
    onSelectWorktree,
    onOpenTerminal,
    onNewTerminal,
    onProjectMenu,
    onNewWorktree,
    onWorktreeMenu,
    onOpenAgent,
    onSpace,
    t,
    lang,
    change,
    query,
    setQuery,
    sort,
    setSort,
    sorting,
    setSorting,
    setTemporary,
    section,
    previous,
    searching,
    closed,
    toggle,
    rows,
    locate,
    repoKeys,
    allClosed,
    foldLabel,
    hasRecent,
    menu,
    now,
  }
}

export type SpacesTreeModel = ReturnType<typeof useSpacesTree>
