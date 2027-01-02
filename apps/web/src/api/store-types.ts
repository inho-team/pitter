import type {
  FileContent,
  FileFailure,
  Connection,
  ConnectionFailure,
  ConnectionTerminal,
  HostKeyQuestion,
  ConnectionPrompt,
  TerminalRunning,
  DaemonFailure,
  TerminalBinding,
  AgentItem,
  AgentModel,
  PromptSuggestion,
  AgentQueue,
  PermissionMode,
  BrowserDownload,
  BrowserLoginState,
  BrowserPage,
  BrowserPrefs,
  BrowserProfile,
  BrowserSearch,
  BrowserSpaceView,
  ComputerAsk,
  ComputerUse,
  HostSummary,
  LogSource,
  Scene,
  Transfer,
  Member,
  Team,
  TeamsSnapshot,
  Ticket,
  ReviewNote,
  Workflow,
  WorkflowRun,
  VideoJob,
  VideoStatus,
  AssistantBinding,
  AssistantBot,
  TreeRepo,
} from '@pitter/protocol'
import type { TimedAgent } from './prompt-cache.js'

export type ChatIdentity = TerminalBinding & { agent: string }
export type Pane = {
  paneTitle?: string | undefined
  chat?: ChatIdentity | undefined
  worktreeId?: string
  hostId: string
  terminalId: string
  title: string
}
export type TerminalTab = {
  id: string
  kind: 'terminal'
  panes: Pane[]
  sizes: number[]
  layout?: Layout | undefined
  zoomed?: boolean
  /** 폰 화면에서 보는 칸(paneKey). 넓은 화면은 모든 칸을 보인다. */
  shown?: string
}
/** 에이전트 탭. 새 세션은 첫 보내기 전까지 sessionId가 없고, 고른 모델·effort를 들고 있다. */
export type AgentTab = {
  comparison?: string | undefined
  usageNotice?: string
  id: string
  kind: 'agent'
  assistant?: boolean
  hostId: string
  worktreeId?: string
  sessionId?: string
  agent: string
  title: string
  model?: string
  effort?: string
  /** 새 채팅에서 고른 권한. 세션이 있으면 기기가 준 값을 쓴다. */
  permissionMode?: PermissionMode
  /** 팀원 탭이면 그 팀원(첫 보내기에 실어 서버가 지시문을 붙이고 세션을 묶는다). */
  memberId?: string
  /** 세션을 만드는 중인 첫 메시지(만들어질 때까지 다시 보내지 못하고, 화면에 말풍선으로 보인다). */
  pendingText?: string
}
/** 비교할 두 쪽: 작업 중이거나 스테이지한 변경, 또는 기준 브랜치와 갈라진 뒤의 커밋. */
export type DiffSource = { staged: boolean } | { base: string; mergeBase: string; head: string; oldPath?: string }
/** 파일 탭. diff가 있으면 그 파일의 변경을 보인다. */
export type FileTab = {
  id: string
  kind: 'file'
  checkoutRevision?: number
  hostId: string
  worktreeId: string
  path: string
  preview?: true
  diff?: DiffSource
  /** 이 줄을 보인다. 같은 줄을 다시 골라도 옮겨 가게 고를 때마다 새로 만든다. */
  at?: { line: number; column?: number }
}
/** 시뮬레이터·에뮬레이터 탭. 화면 세션은 칸(DevicePane)이 열고 닫는다. */
export type DeviceTab = {
  id: string
  kind: 'device'
  hostId: string
  /** Pitter 기기 id `<platform>:<orca 기기 id>`. */
  deviceId: string
  title: string
  platform: 'ios' | 'android'
}
/** 내 브라우저 탭. 페이지는 서버가 갖고 탭은 그 목록을 따라간다. */
export type BrowserTab = { id: string; kind: 'browser'; pageId: string; title: string }
/** 에이전트의 브라우저 공간을 보는 탭. 닫아도 공간은 남는다. */
export type SpaceTab = { id: string; kind: 'space'; spaceId: string; title: string }
/** 다른 컴퓨터의 화면을 보는 탭. 연결은 칸(ScreenPane)이 열고 닫는다. */
export type ScreenTab = { id: string; kind: 'screen'; hostId: string; title: string }
/** 최근 로그를 보는 탭. 하나만 열고 그 안에서 출처를 바꾼다. */
export type LogTab = { id: string; kind: 'log'; source: LogSource; title: string }
/** 3D 장면을 보는 탭. name이 없으면 장면 목록이다. fresh: 새 장면이나 새 판을 아직 보지 않았다. */
export type SceneTab = { id: string; kind: 'scene'; name?: string; title: string; fresh?: boolean }
/** 탭으로 여는 작업 화면. */
export type ViewName =
  'work' | 'workBoard' | 'board' | 'calendar' | 'videos' | 'studio' | 'knowledge' | 'mail' | 'trading'
/** 작업 화면 탭. 화면마다 하나다. pick은 영상에서 고를 작업이고, 같은 것을 다시 골라도 가게 고를 때마다 새로 만든다. */
export type ViewTab = { id: string; kind: 'view'; view: ViewName; title: string; pick?: { id: string } }
/** 저장한 서버의 파일을 다루는 탭. 연결마다 하나다. */
export type FilesTab = { id: string; kind: 'files'; connectionId: string; title: string }
/** 저장한 서버의 글 파일을 고치는 탭. */
export type RemoteFileTab = { id: string; kind: 'remote-file'; connectionId: string; path: string; title: string }
/** A tab showing a channel or a direct message (`dm:<member id>`). Shows only the thread when set. */
export type RoomTab = { id: string; kind: 'room'; roomId: string; title: string; thread?: string }
export type Tab = (
  | TerminalTab
  | AgentTab
  | FileTab
  | DeviceTab
  | BrowserTab
  | SpaceTab
  | ScreenTab
  | LogTab
  | SceneTab
  | ViewTab
  | {
      id: string
      kind: 'db-query'
      dbId: string
      title: string
      status: 'connecting' | 'closed' | 'open' | 'failed'
      production: boolean
    }
  | FilesTab
  | RemoteFileTab
  | RoomTab
) &
  TabMark
/** Any tab but a channel. App renders channel tabs itself. */
export type PaneTab = Exclude<Tab, RoomTab>
/** 에이전트 칸이 보는 대화(항목은 순서대로, itemId마다 가장 큰 revision). */
export type AgentView = {
  turnId?: string
  stopping?: import('@pitter/protocol').StopState
  sending?: boolean
  forced?: boolean
  promptSuggestion?: PromptSuggestion
  startedAt?: number
  history?: { state: 'ready' | 'loading' | 'failed'; load(): void; jump?(): void }
  jumped?: string
  gaps?: { id: string; beforeId: string; state: 'ready' | 'loading' | 'failed'; load(): void }[]
  items: AgentItem[]
  working: boolean
  contextPercent?: number
  queue?: AgentQueue
}
export type AgentSink = { update(view: AgentView): void; ended(reason: string): void }
/** 대기 중인 메시지를 다룬 결과. gone: 이미 전달됐거나 없다. changed: 그 사이 다른 곳에서 고쳤다. */
export type QueueOutcome = 'done' | 'unknown' | 'gone' | 'changed' | 'failed'
export type AgentSession = {
  idle?(): boolean
  resume?(): void
  setSuggestions(enabled: boolean): void
  dispose(): void
}
export type AgentOptions = {
  models: AgentModel[]
  current: { model?: string; effort?: string; permissionMode?: string }
  permissionModes: PermissionMode[]
}
/** error는 실패, warn은 곧 막힐 일, info는 알려 주기만 하는 말이다. */
export type NoticeTone = 'info' | 'warn' | 'error'
export type Notice = {
  id: string
  message: string
  requestFailed?: boolean
  daemonFailure?: DaemonFailure
  tone?: NoticeTone
}
export type WorktreeRef = { hostId: string; worktreeId: string }
/** 터미널 화면(xterm)이 받는 쪽. */
export type PaneSink = {
  size?(cols: number, rows: number): void
  reset(): void
  write(data: string): void
  ended(reason: string): void
  /** 스냅샷의 실제 터미널 크기와, 단말 질의에 서버 쪽이 답하는 터미널인지(그리기 전에 부른다). */
  snapshot?(info: { cwd?: string; answered: boolean; cols: number; rows: number }): void
}
/** 폰 크기로 맞춘 터미널(데스크톱 화면에 띠로 보인다). */
export type PaneFit = { mode: 'phone'; cols?: number; rows?: number; restoreAt?: number }
export type PaneSession = {
  focus?(): void
  input(data: string, automatic?: boolean): void
  resize(cols: number, rows: number): void
  dispose(): void
}

export type PitterState = {
  disconnected: boolean
  assistant?: TeamsSnapshot['assistant']
  assistantBot: AssistantBot
  /** 새 대화로 시작하기 전의 비서 대화들. */
  assistantPast: AssistantBinding[]
  hosts: HostSummary[]
  trees: Record<string, TreeRepo[]>
  tabs: Tab[]
  /** 보고 있는 탭. 화면을 나눴으면 초점이 있는 그룹의 탭이다. */
  activeTabId?: string
  /** 탭을 보이라고 한 횟수. 이미 고른 탭을 다시 열어도 늘어, 탭을 덮은 화면이 걷힌다. */
  shows: number
  /** 가운데 화면을 나눈 탭 그룹. */
  groups: TabGroups
  selectedWorktree?: WorktreeRef | undefined
  selectedApproval?: string
  pendingDecisions?: ReadonlySet<string>
  approvals?: import('@pitter/protocol').ApprovalRequest[]
  notices: Notice[]
  /** 내 브라우저 페이지(browser.changed). 데스크톱 앱이 아니면 비어 있다. */
  browserPages: Record<string, BrowserPage>
  /** 내 탭에서 받은 파일. 먼저 받은 것이 앞이다. */
  browserDownloads: BrowserDownload[]
  browserSearch: BrowserSearch
  browserPrefs: BrowserPrefs
  /** 기본 프로필을 뺀 나머지. */
  browserProfiles: BrowserProfile[]
  /** 에이전트의 브라우저 공간(browser.changed). */
  browserSpaces: BrowserSpaceView[]
  /** 저장한 내 로그인을 아직 쓸 수 없는 이유. */
  browserLogin?: BrowserLoginState | undefined
  /** 앱 조작 카드와 허용(computer.changed). */
  computerGuard?: 'secure' | 'armed' | 'unarmed' | 'remote' | undefined
  computerPaused: boolean
  computerAsks: ComputerAsk[]
  computerUses: ComputerUse[]
  /** 기기마다 orca 에이전트 세션 목록(agents.changed). 앱 조작 카드가 있는 채팅은 나를 기다리는 상태다. */
  agents: Record<string, TimedAgent[]>
  /** 기기마다 쓸 수 있는 에이전트 id. */
  agentsAvailable: Record<string, string[]>
  /** 폰 크기로 맞춘 터미널(paneKey → 상태). 데스크톱 크기로 돌아오면 지운다. */
  fits: Record<string, PaneFit>
  /** 출력이 빠진 터미널. 사용자가 알림을 닫으면 탭을 닫을 때까지 'dismissed'로 둔다. */
  gaps: Record<string, 'shown' | 'dismissed'>
  /** 팀·팀원(Pitter 고유 상태, teams.changed). */
  teams: Team[]
  members: Member[]
  /** 티켓(Pitter 고유 상태, tickets.changed). */
  tickets: Ticket[]
  maintenance?: import('@pitter/protocol').Maintenance
  reviews: import('@pitter/protocol').WatchedReview[]
  /** Line notes for the comparison view. */
  notes: ReviewNote[]
  /** 워크플로우와 실행 기록(workflows.changed). */
  workflows: Workflow[]
  runs: WorkflowRun[]
  activity: import('@pitter/protocol').ActivityEvent[]
  /** 3D 장면(scenes.changed). 폰에는 아직 오지 않는다. */
  scenes: Scene[]
  /** 이 앱에 장면 키트가 있다. */
  scenesReady: boolean
  /** 영상 작업과 준비물(video.changed). 준비물은 처음 읽기 전에는 없다. */
  videoJobs: VideoJob[]
  videoStatus: VideoStatus | null
  /** Goes up when mail changed (mail.changed) or may have while disconnected. The mail screen then reads again. */
  mailNews: number
  /** 고치는 중인 파일(탭 id → 글). */
  drafts: Record<string, Draft>
  /** 저장하지 않은 글이 있는 탭을 닫거나 편집을 끝내려 해 묻는 중이다. */
  leaving?: { tabId: string; next: 'close' | 'read' } | undefined
  /** 보지 않는 사이 벨이 울린 탭. */
  bells: Record<string, true>
  /** 도는 프로그램이 있어 끝낼지 묻는 터미널. */
  ending?: EndingTerminal | undefined
  /** 고정해서 닫을지 묻는 탭. end가 있으면 그 터미널까지 끝낸다. */
  closingPinned?: { tabId: string; end?: Pane } | undefined
  /** 저장한 서버와 열린 SSH 터미널(connections.changed). */
  databases: import('@pitter/protocol').DbConnection[]
  ssh: SshState
  /** 서버와 주고받는 파일(transfers.changed). 파일 탭을 열기 전에는 읽지 않는다. */
  transfers: Transfer[]
  /** 열린 워크플로우 편집기. */
  editor: { workflowId: string; runId?: string } | null
}

/** Marks the user put on tabs. Pinned tabs always gather at the front. */
export type TabMark = { pinned?: true; color?: string }

/** 도는 프로그램이 있어 끝낼지 묻는 터미널. */
export type EndingTerminal = TerminalRunning & { pane: Pane }

/** The dialog shown to the user while connecting. */
export type SshAsk =
  | { kind: 'host_key'; question: HostKeyQuestion }
  | { kind: 'prompt'; prompt: ConnectionPrompt }
  | { kind: 'failed'; connectionId: string; failure: ConnectionFailure }

export type SshState = {
  temporary?: Connection[]
  quickMode?: 'ssh' | 'sftp' | undefined
  recent?: (import('@pitter/protocol').QuickAddress & { protocol: 'ssh' | 'sftp' })[]
  /** false before the first read. */
  loaded: boolean
  connections: Connection[]
  terminals: ConnectionTerminal[]
  startup?: Record<string, { hostId: string; command: string; ready: boolean }>
  /** The connections being established. */
  connecting: string[]
  /** Why the last open failed. Cleared when opened again. */
  failed: Record<string, ConnectionFailure>
  ask?: SshAsk | undefined
  /** The create/edit dialog. Without an id, it is a new connection. */
  form?: { id?: string } | undefined
}

/** 고치는 중인 파일(탭 id마다). 창 폭을 바꿔 편집기가 새로 만들어져도 남도록 화면 저장소에 둔다. */
export type Draft = {
  text: string
  /** 읽었거나 마지막으로 저장한 글. text와 다르면 저장하지 않은 글이 있다. */
  saved: string
  version: string
  /** 편집기 밖에서 글을 바꾸면 늘어난다. 편집기를 새로 만든다. */
  rev: number
  lineBreak: '\n' | '\r\n'
  saving?: true
  beforeFormat?: string | undefined
  /** 저장하지 않았다: 그 사이 파일이 바뀌었거나 없어졌다. disk는 지금 디스크의 글이다. */
  conflict?: Conflict
  /** failure는 저장한 서버의 파일에서 온 까닭이다. */
  error?: { unknown: boolean; message: string; failure?: FileFailure }
}
/** in-place: 서버가 바꿔치기를 못 해 그대로 덮어써야 한다. 받아들이면 그 version 위에 쓴다. */
export type Conflict =
  | { reason: 'changed'; disk: FileContent }
  | { reason: 'missing' }
  | { reason: 'not-utf8' }
  | { reason: 'in-place'; version: string }

export type Direction = 'right' | 'down'
export type Layout = string | { direction: Direction; ratio: number; first: Layout; second: Layout }

/**
 * Tab groups that split the center area. Each group has one tab row and shows one tab.
 * Tab order follows the full list; this holds only which group each tab is in.
 */
export type TabGroups = {
  /** Positions of the groups. Leaves are group ids. */
  layout: Layout
  /** Tab id → group id. */
  of: Record<string, string>
  /** Group id → the id of the tab that group shows. */
  shown: Record<string, string>
  focused: string
}
