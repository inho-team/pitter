import { createMockPaperTrades } from '../src/api/mock-paper-trades.js'
import { mockDatabase } from '../src/api/mock-database.js'
import { mockSchedule, mockCalendar } from '../src/api/mock-schedule.js'
import { createMockBotTools } from '../src/api/mock-bot-tools.js'
import { createMockConnections } from '../src/api/mock-connections.js'
import { createMockMail } from '../src/api/mock-mail.js'
import { createMockKnowledge } from '../src/api/mock-knowledge.js'
import type {
  AgentSummary,
  Connection,
  ClientMessage,
  TerminalRunning,
  HostSummary,
  PitterSettings,
  ServerMessage,
  TreeRepo,
} from '@pitter/protocol'
import { type PitterClient } from '../src/api/client.js'

import { fakeWorkspace } from './fake-workspace.js'
import { fakeReview } from './fake-review.js'
import { fakeRemote } from './fake-remote.js'
import { fakeBrowser } from './fake-browser.js'
import { fakeCollaboration } from './fake-collaboration.js'
import { fakeMedia } from './fake-media.js'
import { fakePreferences } from './fake-preferences.js'

export { safeRemoval, sampleStatus, sampleHistory, C1, C2 } from './fake-workspace.js'
export type { FakeScreen } from './fake-browser.js'
export type { FakeScreenConn, FakeDeviceConn } from './fake-remote.js'

/** 시험용 가짜 서버 연결. */
export function fakeClient(
  init: { hosts?: HostSummary[]; trees?: Record<string, TreeRepo[]>; connections?: Connection[] } = {},
) {
  const listeners = new Set<(m: ServerMessage) => void>()
  const reconnects = new Set<() => void>()
  const sent: ClientMessage[] = []
  const treeCalls: string[] = []
  const renamed: { hostId: string; terminalId: string; title: string }[] = []
  const state = { hosts: init.hosts ?? [], trees: init.trees ?? {} }
  const workspaceFake = fakeWorkspace()
  const reviewFake = fakeReview()
  const remoteFake = fakeRemote()
  const browserFake = fakeBrowser()
  const collaborationFake = fakeCollaboration()
  const mediaFake = fakeMedia()
  const preferencesFake = fakePreferences()
  const connections = createMockConnections((m) => listeners.forEach((l) => l(m)), undefined, init.connections ?? [])
  const client: PitterClient = {
    botTools: createMockBotTools(),
    ...workspaceFake.api,
    ...reviewFake.api,
    ...remoteFake.api,
    ...browserFake.api,
    ...collaborationFake.api,
    ...mediaFake.api,
    ...preferencesFake.api,
    listHosts: async () => state.hosts,
    tree: async (hostId) => {
      treeCalls.push(hostId)
      return state.trees[hostId] ?? []
    },
    daemon: {
      register: async (name) => connectedHost({ id: 'pc', name, isLocal: false, daemon: { state: 'connected' } }),
      link: async () => undefined,
      unlink: async () => undefined,
      update: async () => undefined,
      setScreen: async () => undefined,
    },
    send: (m) => void sent.push(m),
    onMessage: (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    onReconnect: (fn) => {
      reconnects.add(fn)
      return () => reconnects.delete(fn)
    },
    whoami: async () => ({ kind: 'local' }),
    renameTerminal: async (hostId, terminalId, title) => {
      renamed.push({ hostId, terminalId, title })
    },
    linkPreview: async () => null,
    terminalImage: async () => ({ ok: false }),
    chatImage: async () => ({ ok: false }),
    visual: async () => ({ ok: true, html: '<p>그림</p>', isolated: false, links: [] }),
    calendar: mockCalendar(),
    schedule: mockSchedule(),
    knowledge: createMockKnowledge((m) => listeners.forEach((l) => l(m))),
    database: mockDatabase(),
    paperTrades: createMockPaperTrades(),
    connections: connections.client,
    remoteFiles: connections.files,
    mail: createMockMail((m) => listeners.forEach((l) => l(m))),
    logs: { read: async () => ({ log: '', lines: [] }) },
    machine: {
      ports: async () => ({ ports: [] }),
      stopPort: async () => ({ state: 'stopped' }),
      resources: async () => ({
        memory: { used: 1, total: 2, percent: 50 },
        cores: 1,
        pitter: { memory: 1, cpu: 1 },
        worktrees: [],
      }),
      updates: async () => ({ supported: true, updates: [] }),
      runUpdate: async () => ({ state: 'done' }),
    },
  }
  const { files, worktrees, discards, git, gitCalls, reads } = workspaceFake.controls
  const { pr, prCalls } = reviewFake.controls
  const { lock, deviceCalls, deviceLists, deviceConns, screenConns, computerCalls, computerFail, remote, remoteCalls } =
    remoteFake.controls
  const { browserCalls, permissions, visits, picks, steps, marks, elements, screens, browserFail } =
    browserFake.controls
  const { review, teams, teamCalls, tickets, ticketCalls, workflows, workflowCalls, workflowFail } =
    collaborationFake.controls
  const { speech, speechCalls, video, videoCalls, sceneCalls } = mediaFake.controls
  const { ext, settingsCalls, held, usageCalls, pushCalls } = preferencesFake.controls
  return {
    files,
    client,
    worktrees,
    discards,
    review,
    pr,
    prCalls,
    lock,
    deviceCalls,
    deviceLists,
    deviceConns,
    screenConns,
    teams,
    teamCalls,
    tickets,
    ticketCalls,
    workflows,
    workflowCalls,
    video,
    videoCalls,
    sceneCalls,
    workflowFail,
    settingsCalls,
    held,
    speech,
    speechCalls,
    set holdFail(v: Error | undefined) {
      ext.holdFail = v
    },
    usageCalls,
    pushCalls,
    browserCalls,
    permissions,
    visits,
    /** 고르기를 끝내는 손과, 채팅에 보낸 요소. */
    picks,
    steps,
    marks,
    elements,
    screens,
    browserFail,
    computerCalls,
    computerFail,
    get settings() {
      return ext.settings
    },
    set settings(v: PitterSettings) {
      ext.settings = v
    },
    get settingsFail() {
      return ext.settingsFail
    },
    set settingsFail(v: Error | undefined) {
      ext.settingsFail = v
    },
    usage: ext.usage,
    renamed,
    set running(v: TerminalRunning) {
      ext.running = v
    },
    sent,
    treeCalls,
    state,
    remote,
    remoteCalls,
    git,
    gitCalls,
    reads,
    emit: (m: ServerMessage) => listeners.forEach((l) => l(m)),
    reconnect: () => reconnects.forEach((l) => l()),
  }
}

export const connectedHost = (over: Partial<HostSummary> = {}): HostSummary => ({
  id: 'h1',
  name: 'MacBook',
  isLocal: true,
  state: 'connected',
  appVersion: '1.4.310',
  verified: true,
  ...over,
})

export const sampleTree: TreeRepo[] = [
  {
    id: 'repo-1',
    name: 'krill',
    worktrees: [
      { id: 'wt-main', branch: 'main', isMain: true, displayName: 'main', terminals: [{ id: 'term-1', title: 'zsh' }] },
      { id: 'wt-tabs', branch: 'feat/desktop-tabs', isMain: false, displayName: 'feat/desktop-tabs', terminals: [] },
    ],
  },
]

export const summary = (over: Partial<AgentSummary> = {}): AgentSummary => ({
  hostId: 'h1',
  sessionId: 's1',
  worktreeId: 'wt-main',
  agent: 'claude',
  status: 'idle',
  title: 'Fix the build',
  lastMessage: 'Done.',
  updatedAt: 1,
  ...over,
})
