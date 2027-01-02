import type { SceneTab, Tab } from '../store-types.js'
import { type TimedAgent } from '../prompt-cache.js'
import {
  type BrowserPage,
  type ComputerAsk,
  type SceneSnapshot,
  type TeamsSnapshot,
  type TicketsSnapshot,
  type NotesSnapshot,
  type WorkflowsSnapshot,
  type VideoJob,
  isVideoJobOver,
  DEFAULT_ASSISTANT,
} from '@pitter/protocol'
import { syncAssistantTabs } from '../assistant-tab.js'
import { sceneTabId, sceneTab, browserTabId, pageTitle, browserTab } from './helpers.js'
import { withLists } from '../response.js'
import type { StoreActions } from './actions.js'
import { type StoreState } from './state.js'

export function createData(ctx: StoreState & { actions: () => StoreActions }) {
  // 서버가 밀어 준 기기 목록이 처음 읽은 목록보다 새것이다.
  const pushed = { hosts: false, teams: false, tickets: false, workflows: false, scenes: false, video: false }
  /** 새 장면과 새 판은 보던 탭을 바꾸지 않고 뒤에 연다. */
  const syncScenes = (snap: SceneSnapshot) => {
    const before = new Map(ctx.state.scenes.map((s) => [s.name, s.versions.at(-1)!.n]))
    const changed = pushed.scenes ? snap.scenes.filter((s) => (before.get(s.name) ?? 0) < s.versions.at(-1)!.n) : []
    pushed.scenes = true
    const names = new Set(snap.scenes.map((s) => s.name))
    let tabs = ctx.state.tabs.filter((t) => t.kind !== 'scene' || t.name === undefined || names.has(t.name))
    for (const s of changed) {
      const tab: SceneTab = { ...sceneTab(s), fresh: ctx.state.activeTabId !== sceneTabId(s.name) }
      tabs = tabs.some((t) => t.id === tab.id)
        ? tabs.map((t) => (t.id === tab.id ? { ...t, ...tab } : t))
        : [...tabs, tab]
    }
    const lost = ctx.state.activeTabId !== undefined && !tabs.some((t) => t.id === ctx.state.activeTabId)
    ctx.set({
      scenes: snap.scenes,
      scenesReady: snap.available,
      ...(changed.length || tabs.length !== ctx.state.tabs.length ? { tabs } : {}),
      ...(lost && ctx.state.tabs.some((t) => t.id === ctx.state.activeTabId) ? { activeTabId: tabs.at(-1)?.id } : {}),
    })
  }
  const putVideo = (job: VideoJob) => {
    // A cached take can finish over the socket before the create request returns.
    const current = ctx.state.videoJobs.find((j) => j.id === job.id)
    if (current && (isVideoJobOver(current.status) || (current.status === 'running' && !isVideoJobOver(job.status))))
      return
    ctx.set({
      videoJobs: current ? ctx.state.videoJobs.map((j) => (j.id === job.id ? job : j)) : [...ctx.state.videoJobs, job],
    })
  }
  /** 워크플로우 바꾸기: 돌아온 스냅샷을 건다. 실패는 알리고 다시 던진다. */
  const flowsCall = async (p: Promise<WorkflowsSnapshot>): Promise<WorkflowsSnapshot> => {
    try {
      const snap = withLists(await p, 'workflows', 'runs')
      ctx.set({ workflows: snap.workflows, runs: snap.runs })
      return snap
    } catch (e) {
      ctx.notify(e)
      throw e
    }
  }
  /** 티켓 바꾸기: 팀과 같이 돌아온 스냅샷을 건다. */
  const notesCall = (p: Promise<NotesSnapshot>): Promise<boolean> =>
    p
      .then((snap) => withLists(snap, 'notes'))
      .then(
        ({ notes }) => {
          ctx.set({ notes })
          return true
        },
        (e: unknown) => {
          ctx.notify(e)
          return false
        },
      )
  const ticketsCall = async (p: Promise<TicketsSnapshot>): Promise<void> => {
    try {
      ctx.set({ tickets: withLists(await p, 'tickets').tickets })
    } catch (e) {
      ctx.notify(e)
      throw e
    }
  }
  /** 팀·팀원 바꾸기: 돌아온 스냅샷을 바로 건다. 실패는 알리고 다시 던진다(대화상자가 닫히지 않게). */
  const teamsCall = async (p: Promise<TeamsSnapshot>): Promise<void> => {
    try {
      setTeams(withLists(await p, 'teams', 'members'))
    } catch (e) {
      ctx.notify(e)
      throw e
    }
  }
  // 닫기를 보낸 페이지. 그 전에 떠난 목록이 늦게 와도 탭을 되살리지 않는다.
  const closedPages = new Set<string>()
  /** 확장 프로그램이 앞으로 가져오라고 한 탭. 목록보다 먼저 올 수 있어, 생기면 그때 보인다. */
  let wanted: string | undefined
  window.pitter?.extensions?.onNews((n) => {
    if (n.kind !== 'show') return
    if (ctx.state.browserPages[n.pageId]) ctx.set({ activeTabId: browserTabId(n.pageId) })
    else wanted = n.pageId
  })
  const syncBrowser = (all: BrowserPage[], spaces = ctx.state.browserSpaces) => {
    for (const id of closedPages) if (!all.some((p) => p.id === id)) closedPages.delete(id)
    const pages = all.filter((p) => !closedPages.has(p.id))
    const byId = Object.fromEntries(pages.map((p) => [p.id, p]))
    const kept = ctx.state.tabs.flatMap((t): Tab[] => {
      // 공간 탭은 스스로 열리지 않고, 공간이 끝나면 닫힌다.
      if (t.kind === 'space') return spaces.some((s) => s.id === t.spaceId) ? [t] : []
      if (t.kind !== 'browser') return [t]
      const p = byId[t.pageId]
      return p ? [{ ...t, title: pageTitle(p) }] : []
    })
    const fresh = pages.filter((p) => !kept.some((t) => t.kind === 'browser' && t.pageId === p.id))
    const tabs: Tab[] = [...kept, ...fresh.map(browserTab)]
    const active = ctx.state.tabs.find((t) => t.id === ctx.state.activeTabId)
    const activePage = active?.kind === 'browser' ? active.pageId : undefined
    // 보던 탭이 연 새 창(로그인 팝업 등)은 앞으로 온다. ⌘클릭으로 뒤에서 연 것은 그대로 둔다.
    const popup = fresh.findLast((p) => p.openerId && p.openerId === activePage && !p.background)
    const opener = activePage ? ctx.state.browserPages[activePage]?.openerId : undefined
    const called = wanted !== undefined && byId[wanted] ? wanted : popup?.id
    if (called === wanted) wanted = undefined
    const activeTabId = called
      ? browserTabId(called)
      : tabs.some((t) => t.id === ctx.state.activeTabId)
        ? ctx.state.activeTabId
        : opener && byId[opener]
          ? browserTabId(opener)
          : tabs.at(-1)?.id
    ctx.set({ browserPages: byId, browserSpaces: spaces, tabs, ...ctx.moved(activeTabId) })
  }

  /** 앱 조작 요청을 표시하기 전 상태와 Claude의 마지막 작업 완료 시각. */
  const sessionsOf = new Map<string, TimedAgent[]>()
  /** 앱 조작 카드가 있는 채팅을 나를 기다리는 상태로 바꾼다. 바뀐 것이 없으면 앞의 목록을 그대로 쓴다. */
  const marked = (hostId: string, asks: ComputerAsk[]): TimedAgent[] => {
    const list = sessionsOf.get(hostId) ?? []
    const asking = new Set(asks.flatMap((a) => (a.session.hostId === hostId ? [a.session.sessionId] : [])))
    if (!list.some((s) => asking.has(s.sessionId) && s.status !== 'attention')) return list
    return list.map((s) => (asking.has(s.sessionId) ? { ...s, status: 'attention' } : s))
  }

  // 메인 세션은 목록이 늦게 도착해도 팀 스냅샷의 바인딩으로 복구한다.
  const setTeams = (snap: TeamsSnapshot) => {
    const { teams, members, assistant, assistantBot = DEFAULT_ASSISTANT, assistantPast = [] } = snap
    const tabs = syncAssistantTabs(ctx.state.tabs, { assistant, assistantBot, agents: ctx.state.agents })
    ctx.set({ teams, members, assistant, assistantBot, assistantPast, tabs })
    ctx.actions().syncRooms()
  }
  return {
    pushed,
    syncScenes,
    putVideo,
    flowsCall,
    notesCall,
    ticketsCall,
    teamsCall,
    closedPages,
    syncBrowser,
    sessionsOf,
    marked,
    setTeams,
  }
}
export type StoreData = ReturnType<typeof createData>
