import type { SceneSource } from '@pitter/scene'
import type { ChannelAction, ChannelSnapshot, DrivePage, DriveQuery, DriveStatus } from '@pitter/protocol'
import type { BotToolsClient } from '../../chrome/BotTools.js'
import type {
  PaperOrder,
  PaperTradeList,
  TrendsChange,
  TrendsState,
  TrendResults,
  TrendQuery,
  ApprovedSummary,
  PersonalState,
  PersonalChange,
  CalendarClient,
  ScheduleChange,
  ScheduleSnapshot,
  SceneSnapshot,
  StudioRequest,
  StudioResult,
  VideoCheck,
  VideoCheckRequest,
  VideoJob,
  VideoJobCreate,
  VideoLink,
  VideoCue,
  VideoTimelineRequest,
  VideoPlacementRequest,
  VideoClipTimeline,
  VideoEdit,
  VideoSnapshot,
} from '@pitter/protocol'
import type {
  TicketInput,
  TicketPatch,
  TicketsSnapshot,
  NoteInput,
  NotesSnapshot,
  SendToAgent,
  SentToAgent,
  WorkflowInput,
  WorkflowScope,
  WorkflowsSnapshot,
  HostUsage,
  MemberInput,
  MemberPatch,
  PushStatus,
  PushSubscribeInput,
  TeamInput,
  TeamPatch,
  TeamsSnapshot,
  AssistantPatch,
} from '@pitter/protocol'
import { type ConnectionsClient } from '../connections.js'
import { type RemoteFilesClient } from '../remote-files.js'
import { type MailClient } from '../mail.js'
import { type KnowledgeClient } from '../knowledge.js'

export interface ServicesClient {
  pastSessions?(
    request: import('@pitter/protocol').PastSessionRequest,
  ): Promise<import('@pitter/protocol').PastSessionResult>
  /** This phone's web push subscription (device cookie only; absent in the Mac window). */
  push: {
    status(): Promise<PushStatus>
    subscribe(input: PushSubscribeInput): Promise<PushStatus>
    unsubscribe(): Promise<PushStatus>
    test(): Promise<void>
  }
  /** The device's engine usage. With refresh, orca asks the provider again. */
  usage(hostId: string, refresh: boolean, overview?: boolean): Promise<HostUsage>
  /** Tools made by bots. The user reads and approves them. */
  botTools: BotToolsClient
  channels: {
    search?(query: string): Promise<string[]>
    earlier?(roomId: string, before: string): Promise<import('@pitter/protocol').ChannelPage>
    draft?: (id: string, input: WorkflowInput, request: string) => Promise<WorkflowInput>
    skills(): Promise<{ name: string; description: string }[]>
    list(revision: number): Promise<ChannelSnapshot | null>
    act(action: ChannelAction): Promise<ChannelSnapshot>
  }
  /** Teams and members. Changes return the full snapshot. */
  teams: {
    profiles?: import('../../team/PromptProfileField.js').ProfileClient
    list(): Promise<TeamsSnapshot>
    createTeam(input: TeamInput): Promise<TeamsSnapshot>
    patchTeam(id: string, patch: TeamPatch): Promise<TeamsSnapshot>
    deleteTeam(id: string): Promise<TeamsSnapshot>
    createMember(input: MemberInput): Promise<TeamsSnapshot>
    patchMember(id: string, patch: MemberPatch): Promise<TeamsSnapshot>
    deleteMember(id: string): Promise<TeamsSnapshot>
    patchAssistant(patch: AssistantPatch): Promise<TeamsSnapshot>
    personal(change?: PersonalChange): Promise<PersonalState>
    renewAssistant(summary?: ApprovedSummary): Promise<TeamsSnapshot>
  }
  /** Simulated orders. Adding one returns the whole history. */
  paperTrades: { list(): Promise<PaperTradeList>; add(order: PaperOrder): Promise<PaperTradeList> }
  trends?: {
    state(change?: TrendsChange): Promise<TrendsState>
    items(purpose: TrendQuery['purpose']): Promise<TrendResults>
  }
  calendar: CalendarClient
  schedule: { list(): Promise<ScheduleSnapshot>; save(change: ScheduleChange): Promise<ScheduleSnapshot> }
  /** Line notes in the diff view. Changes return the full snapshot, and other screens get notes.changed. */
  notes: {
    create(input: NoteInput): Promise<NotesSnapshot>
    edit(id: string, text: string): Promise<NotesSnapshot>
    delete(id: string): Promise<NotesSnapshot>
  }
  /** Answers after the device accepts it. The included notes count as sent from then on. */
  sendToAgent(hostId: string, a: SendToAgent): Promise<SentToAgent>
  tickets: {
    delegation?(
      hostId: string,
      sessionId: string,
      setting?: import('@pitter/protocol').Delegation | null,
      quiet?: boolean,
    ): Promise<import('@pitter/protocol').DelegationStatus>
    board?(
      action?: {
        id: string
        action: 'stop' | 'close' | 'decide'
        version: number
        answer?: string
      },
      quiet?: boolean,
    ): Promise<import('@pitter/protocol').CliTask[]>
    start(id: string, delegate?: boolean): Promise<TicketsSnapshot>
    events?(id: string, after: number): Promise<import('@pitter/protocol').TicketEventPage>
    list(): Promise<TicketsSnapshot>
    comment(id: string, body: string): Promise<TicketsSnapshot>
    create(input: TicketInput): Promise<TicketsSnapshot>
    patch(id: string, patch: TicketPatch): Promise<TicketsSnapshot>
    delete(id: string): Promise<TicketsSnapshot>
  }
  /** Workflows and runs. Changes return the full snapshot. */
  workflows: {
    dag?: {
      plan(id: string, brief: string): Promise<WorkflowsSnapshot>
      act(id: string, action: import('@pitter/protocol').DagAction): Promise<WorkflowsSnapshot>
    }
    list(): Promise<WorkflowsSnapshot>
    ensure(scope: WorkflowScope, ownerId: string, process?: WorkflowInput): Promise<WorkflowsSnapshot>
    remove(id: string): Promise<WorkflowsSnapshot>
    save(id: string, input: WorkflowInput): Promise<WorkflowsSnapshot>
    setOn(id: string, on: boolean): Promise<WorkflowsSnapshot>
    run(id: string): Promise<WorkflowsSnapshot>
    decide(runId: string, option: string): Promise<WorkflowsSnapshot>
    cancel(runId: string): Promise<WorkflowsSnapshot>
  }
  /** The video engine. File paths are absolute paths on the computer running the server. */
  /** 3D scenes. The list arrives over the WebSocket (scenes.changed). */
  scenes: {
    snapshot(): Promise<SceneSnapshot>
    /** The scene kit's code. Fetched only once. */
    kit(): Promise<string>
    load(name: string, n: number): Promise<SceneSource>
    remove(name: string): Promise<SceneSnapshot>
  }
  video: {
    studio(q: StudioRequest): Promise<StudioResult>
    snapshot(): Promise<VideoSnapshot>
    check(q: VideoCheckRequest): Promise<VideoCheck>
    create(q: VideoJobCreate): Promise<VideoJob>
    cancel(id: string): Promise<VideoJob>
    /** An address for playing or downloading the output. Expires after a while. */
    link(id: string, name: string): Promise<VideoLink>
    timeline(id: string, q: VideoTimelineRequest): Promise<VideoClipTimeline>
    place(id: string, q: VideoPlacementRequest): Promise<VideoEdit>
    cues(id: string): Promise<VideoCue[]>
  }
  knowledge: KnowledgeClient
  reports?: import('@pitter/protocol').ReportClient
  database: import('../database.js').DatabaseClient
  drive?: {
    close(): Promise<unknown>
    account(action: 'open' | 'connect' | 'disconnect'): Promise<DriveStatus>
    files(query: DriveQuery): Promise<DrivePage>
    upload(query: Extract<DriveQuery, { action: 'upload' | 'replace' }>, file: File, signal: AbortSignal): Promise<void>
    download(id: string, pdf: boolean, signal: AbortSignal): Promise<Blob>
  }
  connections: ConnectionsClient
  /** Files and transfers on saved servers. */
  remoteFiles: RemoteFilesClient
  mail: MailClient
}
