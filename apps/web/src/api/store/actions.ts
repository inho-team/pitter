import type { Pane, DiffSource, Tab, WorktreeRef } from '../store-types.js'
import type { Layout, Direction, DropEdge } from '../../terminal/pane-layout.js'
import type { Room, ServerMessage, TicketPatch, WorkflowScope } from '@pitter/protocol'

type PaneRef = Pick<Pane, 'hostId' | 'terminalId'>
// 서로 다른 기능이 호출하는 메서드만 명시한다.
export interface StoreActions {
  loadDatabases(): Promise<void>
  openBrowser: (url?: string, options?: { background: boolean; split: boolean }, host?: string) => Promise<void>
  openFilesTab: (connectionId: string) => void
  openFile: (ref: WorktreeRef, path: string, diff?: DiffSource, line?: number, column?: number) => string
  closeTerminal: (pane: Pane) => void
  openAssistant: () => boolean
  startAgent: (ref: WorktreeRef, agent: string, quote?: string) => string
  openMember: (memberId: string, workspace?: { hostId: string; worktreeId: string }) => 'opened' | 'no-worktree'
  patchTicket: (id: string, p: TicketPatch) => Promise<void>
  ensureWorkflow: (scope: WorkflowScope, ownerId: string) => Promise<string | undefined>
  attachAgent: (hostId: string, sessionId: string, quote?: string) => void
  sendAgent: (
    tabId: string,
    text: string,
    files?: File[],
    queue?: boolean,
    pinned?: boolean,
  ) => boolean | Promise<boolean>
  leaveTab: (tabId: string, next?: 'close' | 'read') => void
  hasWorktree: (ref: WorktreeRef) => boolean
  hasRoom: (roomId: string) => boolean
  syncRooms: (next?: Room[] | undefined) => void
  splitTab: (tab: string, edge: DropEdge, target?: string) => void
  openBeside: (tab: string, source: string, background: boolean) => void
  joinTab: (tab: string, group: string) => void
  rememberClosed: (tab: Tab, index: number) => void
  rememberKilled: (pane: PaneRef) => Set<string>
  setCwd: (pane: PaneRef, cwd: string) => undefined
  cwdOf: (pane: PaneRef) => string | undefined
  onTerminalMessage: (l: (m: ServerMessage) => void) => () => boolean
  activate: (tabId: string) => void
  attachTerminal: (hostId: string, terminalId: string, title: string, worktreeId?: string) => void
  createTerminal: (ref: WorktreeRef, cwd?: string) => Promise<string>
  splitPane: (tabId: string, direction: Direction, source?: Pane) => Promise<void>
  showPane: (tabId: string, pane: Pick<Pane, 'hostId' | 'terminalId'>) => void
  resizePanes: (tabId: string, sizes: number[], layout?: Layout) => void
  closeTabs: (ids: string[]) => void
  closeTab: (tabId: string) => void
}
