import type { DraftSnapshot } from '../../agent/draft-memory.js'
import { errorMessage } from '../api-failure.js'
import { serverText, uiText } from '../../i18n/server-text.js'
import type { AgentTab, AgentSession, NoticeTone, Notice, PaneSession, PitterState } from '../store-types.js'
import { paneKey } from '../../terminal/pane-layout.js'
import {
  type Alert,
  type AgentSummary,
  BROWSER_PREFS,
  type ServerMessage,
  DEFAULT_ASSISTANT,
  TerminalForegroundEvent,
} from '@pitter/protocol'
import { applyTerminalForeground, TerminalForegroundDuringTreeRead } from '@pitter/app-core/terminal-foreground'
import { sessionLayout } from '../session-layout.js'
import { savedGroups } from '../saved-groups.js'
import { oneGroup, settleGroups } from '../../chrome/tab-groups.js'
import { ApiFailure, type PitterClient } from '../client.js'
import { NO_SSH } from '../connection-tools.js'
import { createTabTools } from '../tab-tools.js'
import { isSshHost } from '../terminal-id.js'
import { tabMarks } from '../tab-marks.js'
import { PaneMemory, appendNotice, noticeOf, newId, syncTitles } from './helpers.js'

function treeUpdates(
  get: () => PitterState,
  set: (patch: Partial<PitterState>) => void,
  client: PitterClient,
  notify: (error: unknown) => void,
) {
  const treeRequests = new Map<string, number>()
  const foregroundDuringRead = new TerminalForegroundDuringTreeRead()
  const updateForeground = (event: TerminalForegroundEvent) => {
    const parsed = TerminalForegroundEvent.safeParse(event)
    if (!parsed.success) return
    const { hostId } = parsed.data
    foregroundDuringRead.record(parsed.data)
    const repos = get().trees[hostId]
    if (!repos) return
    const tree = applyTerminalForeground(repos, parsed.data)
    if (tree !== repos) set({ trees: { ...get().trees, [hostId]: tree } })
  }
  const refreshTree = async (hostId: string) => {
    // SSH 터미널은 기기가 아니라 저장한 서버에 있다.
    if (isSshHost(hostId)) return
    // 화면 전용 데몬은 워크트리나 터미널을 제공하지 않는다.
    const host = get().hosts.find((h) => h.id === hostId)
    if (host?.daemon?.terminals === false && host.state !== 'connected') return
    const generation = (treeRequests.get(hostId) ?? 0) + 1
    treeRequests.set(hostId, generation)
    const finish = foregroundDuringRead.begin(hostId)
    try {
      const tree = finish(await client.tree(hostId))
      if (!tree || treeRequests.get(hostId) !== generation || get().disconnected) return
      const selected = get().selectedWorktree
      const stale =
        selected?.hostId === hostId && !tree.some((repo) => repo.worktrees.some((w) => w.id === selected.worktreeId))
      set({
        ...(stale ? { selectedWorktree: undefined } : {}),
        trees: { ...get().trees, [hostId]: tree },
        tabs: syncTitles(get().tabs, hostId, tree),
      })
    } catch (e) {
      finish()
      notify(e)
    }
  }

  return { treeRequests, refreshTree, updateForeground }
}

export function createState(
  client: PitterClient,
  storage: Storage | undefined,
  tools: () => ReturnType<typeof createTabTools>,
) {
  const layout = storage ? sessionLayout(storage, () => newId('tab')) : undefined
  const marks = tabMarks(storage)
  const places = savedGroups(storage)
  const alertSubs = new Set<(a: Alert) => void>()
  let state: PitterState = {
    disconnected: false,
    hosts: [],
    trees: {},
    tabs: [],
    notices: [],
    browserPages: {},
    browserDownloads: [],
    browserSearch: 'google',
    browserPrefs: BROWSER_PREFS,
    browserProfiles: [],
    browserSpaces: [],
    computerControls: [],
    computerPaused: false,
    computerAsks: [],
    computerUses: [],
    agents: {},
    agentsAvailable: {},
    fits: {},
    gaps: {},
    bells: {},
    groups: oneGroup(),
    shows: 0,
    drafts: {},
    teams: [],
    members: [],
    assistantBot: DEFAULT_ASSISTANT,
    assistantPast: [],
    tickets: [],
    reviews: [],
    notes: [],
    workflows: [],
    runs: [],
    activity: [],
    scenes: [],
    scenesReady: false,
    videoJobs: [],
    videoStatus: null,
    mailNews: 0,
    databases: [],
    ssh: NO_SSH,
    transfers: [],
    editor: null,
  }
  // 초안은 탭 정보와 함께 저장하지 않는다. 작성창이 마운트되면 한 번만 가져간다.
  const agentQuotes = new Map<string, { tab: AgentTab; quote: string }>()
  // 창 크기나 폰의 선택 칸이 바뀌어 화면을 다시 그려도 초안은 탭이 닫힐 때까지 메모리에만 둔다.
  const chatDrafts = new Map<string, DraftSnapshot>()
  const paneMemory = new Map<string, PaneMemory>()
  const listeners = new Set<() => void>()
  const settle = (before: PitterState) => {
    const { groups, active } = settleGroups(
      state.groups,
      state.tabs.map((t) => t.id),
      { ids: before.tabs.map((t) => t.id), active: before.activeTabId },
      state.activeTabId,
      places.waiting(state),
    )
    const { activeTabId: _, ...rest } = state
    state = { ...rest, groups, ...(active ? { activeTabId: active } : {}) }
    places.arrived(state)
    places.save(state)
  }
  function persist(before: PitterState) {
    if (before.tabs !== state.tabs || before.browserPages !== state.browserPages) marks.save(state)
    if (
      before.tabs !== state.tabs ||
      before.selectedWorktree !== state.selectedWorktree ||
      before.activeTabId !== state.activeTabId
    )
      layout?.save(state)
  }
  const set = (patch: Partial<PitterState>) => {
    const before = state
    state = { ...state, ...patch }
    if (layout && (patch.trees || patch.agents || patch.hosts || patch.assistant || patch.ssh))
      state = { ...state, ...layout.restore(state) }
    if (before.tabs !== state.tabs) state = { ...state, tabs: marks.settle(before.tabs, state) }
    if (before.tabs !== state.tabs || before.activeTabId !== state.activeTabId || before.groups !== state.groups)
      settle(before)
    persist(before)
    clean(before)
    // 이미 고른 탭도 patch에 적으면 다시 보이라는 뜻이다. 그대로 두는 갱신은 적지 않는다.
    if (patch.activeTabId !== undefined || before.activeTabId !== state.activeTabId)
      state = { ...state, shows: state.shows + 1 }
    if (before.activeTabId !== state.activeTabId) {
      tools().visited(state.activeTabId)
      tools().hush(state.activeTabId)
    }
    for (const l of listeners) l()
  }
  /** 고른 탭이 바뀔 때만 적는다. */
  const moved = (activeTabId: string | undefined) =>
    activeTabId === state.activeTabId ? {} : ({ activeTabId } as Pick<PitterState, 'activeTabId'>)
  const terminalListeners = new Set<(m: ServerMessage) => void>()
  const pendingOpens = new Map<string, { resolve(id: string): void; reject(e: Error): void }>()
  // 화면에 붙어 있는 터미널 칸. 탭을 닫으면 여기서 detach를 보낸다.
  const sessions = new Map<string, PaneSession>()
  const agentSessions = new Map<string, AgentSession>()
  // reqId로 답을 기다리는 에이전트 요청(만들기·옵션·터미널로 보기).
  const pendingAgent = new Map<string, { resolve(m: ServerMessage): void; reject(e: Error): void }>()
  const request = (reqId: string) =>
    new Promise<ServerMessage>((resolve, reject) => pendingAgent.set(reqId, { resolve, reject }))
  // 서버 WebSocket이 다시 열리면 이전 연결로 보낸 요청의 답은 오지 않는다.
  const failRequests = () => {
    for (const p of pendingOpens.values()) p.reject(new Error(uiText('storeError.checkList')))
    pendingOpens.clear()
    const waiting = [...pendingAgent.values()]
    pendingAgent.clear()
    for (const p of waiting) p.reject(new Error(uiText('storeError.noResponse')))
  }
  function unknownSessions(list: AgentSummary[]) {
    return list.map((s) => ({ ...s, status: 'unknown' as const }))
  }
  const notify = (e: unknown, tone: NoticeTone = 'error') => {
    const n: Notice =
      e instanceof ApiFailure
        ? noticeOf(e.error)
        : { id: newId('n'), message: tone === 'info' && typeof e === 'string' ? serverText(e) : errorMessage(e) }
    set({ notices: appendNotice(state.notices, { ...n, tone }) })
  }

  const { treeRequests, refreshTree, updateForeground } = treeUpdates(() => state, set, client, notify)

  function clean(before: PitterState) {
    if (before.tabs !== state.tabs && chatDrafts.size) {
      const kept = new Set(state.tabs.filter((t) => t.kind === 'agent').map((t) => t.id))
      for (const id of chatDrafts.keys()) if (!kept.has(id)) chatDrafts.delete(id)
    }
    if (before.tabs !== state.tabs && agentQuotes.size) {
      for (const [id, { tab }] of agentQuotes) {
        const next = state.tabs.find((t) => t.id === id)
        if (
          next?.kind !== 'agent' ||
          next.hostId !== tab.hostId ||
          next.worktreeId !== tab.worktreeId ||
          next.sessionId !== tab.sessionId ||
          next.agent !== tab.agent
        )
          agentQuotes.delete(id)
      }
    }
    if (before.tabs !== state.tabs && paneMemory.size) {
      const kept = new Set(state.tabs.flatMap((t) => (t.kind === 'terminal' ? t.panes.map(paneKey) : [])))
      for (const key of paneMemory.keys()) if (!kept.has(key)) paneMemory.delete(key)
    }
  }
  return {
    layout,
    marks,
    places,
    alertSubs,
    get state() {
      return state
    },
    chatDrafts,
    agentQuotes,
    paneMemory,
    listeners,
    settle,
    set,
    moved,
    terminalListeners,
    pendingOpens,
    sessions,
    agentSessions,
    pendingAgent,
    request,
    failRequests,
    unknownSessions,
    notify,
    treeRequests,
    refreshTree,
    updateForeground,
    client,
    storage,
  }
}
export type StoreState = ReturnType<typeof createState>
