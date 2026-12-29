import type {
  ChatIdentity,
  Pane,
  TerminalTab,
  DiffSource,
  FileTab,
  BrowserTab,
  SceneTab,
  Tab,
  Notice,
  WorktreeRef,
  PitterState,
} from '../store-types.js'
import { daemonFailureIn } from '@pitter/protocol'
import { TerminalDelivery } from '../../terminal/terminal-delivery.js'
import { sameTerminal, type TerminalCommand } from '../../terminal/terminal-history.js'
import { paneKey, restoreLayout } from '../../terminal/pane-layout.js'
import {
  type AnswerOutcome,
  type ApiError,
  type AgentStatus,
  type AgentSummary,
  type BrowserPage,
  type BrowserPlace,
  type HostSummary,
  type Scene,
  type TreeRepo,
} from '@pitter/protocol'
import { errorMessage } from '../api-failure.js'

export class PaneMemory {
  readonly delivery = new TerminalDelivery()
  sentCommands?: { identity: ChatIdentity; items: TerminalCommand[] }
  reading?: {
    identity: ChatIdentity
    source: string | undefined
    top: number
    row?: { id: string; offset: number }
  }
  pending?: Promise<void>
  uncertain?: ChatIdentity
  hold?: { identity: ChatIdentity; id: string; deadline: number; draft: PaneMemory['draft'] }
  draft?: {
    identity: ChatIdentity
    recalled?: string | undefined
    text: string
    files: File[]
    reply: import('../../agent/reply.js').ReplyTarget | undefined
  }
  switchView?: { open: boolean; disabled: boolean; identity: ChatIdentity; addQuote(quote: string): void; run(): void }

  private commandSequence = 0
  rememberCommand(target: ChatIdentity, text: string, sentAt: number, after: string | undefined) {
    const { sessionId, incarnation, agent } = target
    const previous = sameTerminal(target, this.sentCommands?.identity) ? (this.sentCommands?.items ?? []) : []
    this.sentCommands = {
      identity: { sessionId, incarnation, agent },
      items: [...previous.slice(-7), { id: 'command:' + ++this.commandSequence, text, sentAt, after }],
    }
  }
  saveReading(value?: PaneMemory['reading']) {
    if (value) this.reading = value
    else delete this.reading
  }
  saveDraft(value?: PaneMemory['draft']) {
    if (value) this.draft = value
    else delete this.draft
  }
  waitForSubmit(target: ChatIdentity, id: string, draft: PaneMemory['draft']) {
    const { sessionId, incarnation, agent } = target
    this.hold = { identity: { sessionId, incarnation, agent }, id, deadline: Date.now() + 20_000, draft }
  }
  finishSubmit(hold: NonNullable<PaneMemory['hold']>, matched: boolean) {
    if (this.hold !== hold) return false
    delete this.hold
    if (!matched) {
      this.delivery.cancel(hold.id)
      this.markUncertain(hold.identity)
    }
    return true
  }
  markUncertain(identity?: ChatIdentity) {
    if (identity) this.uncertain = identity
    else delete this.uncertain
  }
  beginSend() {
    let done!: () => void
    this.pending = new Promise<void>((resolve) => {
      done = resolve
    })
    return () => {
      delete this.pending
      done()
    }
  }
  registerSwitch(action: NonNullable<PaneMemory['switchView']>) {
    this.switchView = action
    return () => {
      if (this.switchView === action) delete this.switchView
    }
  }
}
export const isFileOf =
  (ref: WorktreeRef) =>
  (t: Tab): t is FileTab =>
    t.kind === 'file' && t.hostId === ref.hostId && t.worktreeId === ref.worktreeId
/** path가 그 경로 자신이거나 그 폴더 아래인지. */
export const isUnder = (path: string, parent: string) => path === parent || path.startsWith(`${parent}/`)
/** 같은 비교 탭인지. 브랜치 비교는 커밋이 늘어도 같은 탭이다. */
export const diffKey = (d: DiffSource | undefined) =>
  !d ? '' : 'staged' in d ? `staged:${d.staged}` : `base:${d.base}`
export const sceneTabId = (name: string) => `scene-${name}`
export const sceneTab = (s: Scene): SceneTab => ({
  id: sceneTabId(s.name),
  kind: 'scene',
  name: s.name,
  title: s.versions.at(-1)!.title,
})
export type { AnswerOutcome }
/** What a notice shows from an error the server sent. */
export const noticeOf = (e: Pick<ApiError, 'message' | 'orcaMethod' | 'daemonFailure'> & { code?: string }): Notice => {
  const daemonFailure = daemonFailureIn(e)
  return {
    id: newId('n'),
    message: e.code === 'orca_error' ? '' : errorMessage(e.message),
    ...(e.code === 'orca_error' ? { orcaFailed: true } : {}),
    ...(e.orcaMethod && e.code === 'orca_unexpected_response' ? { orcaMethod: e.orcaMethod } : {}),
    ...(daemonFailure ? { daemonFailure } : {}),
  }
}

/** 폰 화면에서 보일 칸. 고른 적이 없거나 그 칸이 닫혔으면 마지막 칸. */
export const shownPane = (tab: TerminalTab): Pane | undefined =>
  tab.panes.find((p) => paneKey(p) === tab.shown) ?? tab.panes.at(-1)

export const browserTabId = (pageId: string) => `browser-${pageId}`
export const pageTitle = (p: BrowserPage) => p.title || (URL.parse(p.url)?.host ?? '')
export const browserTab = (p: BrowserPage): BrowserTab => ({
  id: browserTabId(p.id),
  kind: 'browser',
  pageId: p.id,
  title: pageTitle(p),
})

let seq = 0
export const newId = (p: string) => `${p}-${++seq}`

/** 화면 상태. 서버 메시지로 기기·트리를 갱신하고, 탭은 화면이 갖는다(설계 6.1: 표현 상태만). */
/** 구독이 닫혔을 때 다시 붙기 전에 기다리는 시간(ms). */
export const REATTACH_DELAYS = [1000, 2000, 5000, 10000, 30000]

/** 새 브라우저 탭을 여는 자리. 고른 워크트리와 그 프로젝트다. */
export function placeOf({
  selectedWorktree: at,
  trees,
}: Pick<PitterState, 'selectedWorktree' | 'trees'>): BrowserPlace {
  const repo = at && trees[at.hostId]?.find((r) => r.worktrees.some((w) => w.id === at.worktreeId))
  if (!at) return {}
  if (!repo) return { host: at.hostId }
  const worktree = repo.worktrees.find((w) => w.id === at.worktreeId)!
  const name = worktree.displayName || worktree.branch
  return {
    host: at.hostId,
    project: { id: `${at.hostId}/${repo.id}`, name: repo.name },
    worktree: { id: `${at.hostId}/${worktree.id}`, name: `${repo.name} · ${name}`.slice(0, 300) },
  }
}

/** 한 칸을 뺀 탭. 남은 칸이 그 자리를 채운다. */
export function withoutPane(tab: TerminalTab, pane: Pick<Pane, 'hostId' | 'terminalId'>): TerminalTab {
  const keep = tab.panes.map((p) => paneKey(p) !== paneKey(pane))
  const panes = tab.panes.filter((_, i) => keep[i])
  const sizes = tab.sizes.filter((_, i) => keep[i])
  const total = sizes.reduce((a, b) => a + b, 0) || 1
  return {
    ...tab,
    panes,
    layout: restoreLayout(
      tab.layout,
      panes.map((p) => p.terminalId),
    ),
    zoomed: false,
    sizes: sizes.map((s) => s / total),
  }
}

/** 고를 수 있는 워크트리. Pitter 터미널 묶음은 폴더일 뿐이라 Git도 새 터미널도 쓸 수 없다. */
export function worktreeOptions(hosts: PitterState['hosts'], trees: PitterState['trees']) {
  return hosts.flatMap((host) =>
    (trees[host.id] ?? [])
      .filter((repo) => repo.kind !== 'krill')
      .flatMap((repo) => repo.worktrees.map((w) => ({ hostId: host.id, worktreeId: w.id, host, repo, w }))),
  )
}

export function worktreeOf(state: PitterState, hostId: string, terminalId: string): WorktreeRef | undefined {
  for (const repo of state.trees[hostId] ?? [])
    for (const w of repo.worktrees)
      if (w.terminals.some((t) => t.id === terminalId)) return { hostId, worktreeId: w.id }
  return undefined
}

/** 탭에 보일 에이전트 상태. 나눈 터미널은 가장 급한 칸의 상태다. */
export function tabStatus(tab: Tab, agents: Record<string, AgentSummary[]>): AgentStatus | undefined {
  const of = (hostId: string, sessionId: string | undefined) =>
    agents[hostId]?.find((s) => s.sessionId === sessionId)?.status
  if (tab.kind === 'agent') return of(tab.hostId, tab.sessionId)
  if (tab.kind !== 'terminal') return undefined
  const found = tab.panes.map((p) => of(p.hostId, p.terminalId))
  return (['attention', 'working', 'idle'] as const).find((s) => found.includes(s))
}

/** 트리에서 읽은 터미널 제목을 탭 이름에 반영한다(빈 제목이면 그대로 둔다). */
export function syncTitles(tabs: Tab[], hostId: string, tree: TreeRepo[]): Tab[] {
  const titles = new Map<string, { title: string; paneTitle?: string | undefined }>()
  for (const repo of tree) for (const w of repo.worktrees) for (const t of w.terminals) titles.set(t.id, t)
  let changed = false
  const next = tabs.map((tab) => {
    if (tab.kind !== 'terminal' || !tab.panes.some((p) => p.hostId === hostId && titles.has(p.terminalId))) return tab
    const panes = tab.panes.map((p) => {
      const title = p.hostId === hostId ? titles.get(p.terminalId) : undefined
      if (!title || ((!title.title || title.title === p.title) && title.paneTitle === p.paneTitle)) return p
      changed = true
      return { ...p, title: title.title || p.title, paneTitle: title.paneTitle }
    })
    return { ...tab, panes }
  })
  return changed ? next : tabs
}

/** 에이전트 탭 이름을 orca 세션 제목에 맞춘다(바뀐 탭이 없으면 같은 배열). */
export function syncAgentTitles(tabs: Tab[], hostId: string, sessions: AgentSummary[]): Tab[] {
  const titles = new Map(sessions.map((x) => [x.sessionId, x.title]))
  let changed = false
  const next = tabs.map((tab) => {
    // 팀원 탭은 팀원 이름을 제목으로 지킨다.
    if (tab.kind !== 'agent' || tab.hostId !== hostId || !tab.sessionId || tab.memberId || tab.assistant) return tab
    const title = titles.get(tab.sessionId)
    if (!title || title === tab.title) return tab
    changed = true
    return { ...tab, title }
  })
  return changed ? next : tabs
}

/** 지금 화면을 볼 수 있는 기기인지. screen은 데몬이 끊겨도 마지막 값이 남아 있어 연결도 본다. */
export const canWatchScreen = (h: HostSummary | undefined): boolean =>
  h?.daemon?.state === 'connected' && h.daemon.screen?.enabled === true

/** 새 탭 메뉴에 낼, 화면을 볼 수 있는 기기. */
export const screenHosts = (hosts: HostSummary[]): { hostId: string; name: string }[] =>
  hosts.filter(canWatchScreen).map((h) => ({ hostId: h.id, name: h.name }))

export function appendNotice(current: Notice[], next: Notice) {
  const last = current.at(-1)
  if (
    last &&
    last.message === next.message &&
    last.tone === next.tone &&
    last.orcaMethod === next.orcaMethod &&
    !last.daemonFailure &&
    !next.daemonFailure
  )
    return [...current.slice(0, -1), next]
  return [...current.slice(-49), next]
}
