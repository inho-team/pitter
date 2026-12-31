import { applyChannelAction, emptyChannels } from '@pitter/protocol'
import type { AdminLockStatus, DeviceSummary, CloudflareStatus, RemoteStatus, ServerMessage } from '@pitter/protocol'
import { type MockChat } from '../mock-chat.js'
import { ApiFailure } from '../client.js'
import { createUnlockGate, sendAdmin } from '../../admin/unlock.js'
import { createMockGit } from '../mock-git.js'
import { mockScenes } from '../mock-scenes.js'
import { createMockWork, seedWorkThread } from '../mock-work.js'
import { demoSettings } from '../demo-settings.js'
import { createMockConnections } from '../mock-connections.js'
import { type PitterSettings, type ReviewNote, type WorkflowRun, type WorkflowsSnapshot } from '@pitter/protocol'
import { sessions as examples } from './fixtures.js'
import { mockTickets, mockTeams, mockWorkflows } from './teams.js'
import { createLaunch } from './launch.js'
import { createSessions } from './sessions.js'

function initialTeams() {
  const query = new URLSearchParams(typeof location === 'undefined' ? '' : location.search)
  const lang = query.get('lang') === 'ko' ? 'ko' : 'en'
  const teams = mockTeams(import.meta.env.VITE_PITTER_DEMO === '1' ? lang : undefined)
  if (query.has('soloChat'))
    teams.members = teams.members.map((m) => {
      if (m.id !== 'm1') return m
      const copy = { ...m }
      delete copy.session
      return copy
    })
  return teams
}

function sampleSessions(lang?: 'ko' | 'en') {
  if (!lang) return examples
  const sessions = structuredClone(examples)
  const now = Date.now()
  sessions.forEach((session, index) => {
    session.updatedAt = now - index * 1000
  })
  if (lang === 'ko') {
    Object.assign(sessions[0]!, {
      title: '0.3.1 변경 사항 정리',
      lastMessage: '이전 버전과 변경 사항을 비교하고 있어요.',
    })
    Object.assign(sessions[1]!, { title: '업로드 검사 오류 수정', lastMessage: '업로드 검사를 실행할까요?' })
  }
  return sessions
}

export function createRuntime(
  ctx: ReturnType<typeof createSessions> &
    ReturnType<typeof createLaunch> & { device: boolean; chat: MockChat | undefined },
) {
  let settings: PitterSettings = demoSettings(typeof location === 'undefined' ? '' : location.search)
  let teams = initialTeams()
  let channels = emptyChannels()
  applyChannelAction(
    channels,
    {
      kind: 'room',
      room: {
        name: 'release',
        leadId: 'm1',
        participants: ['m1', 'm2', 'm3'].map((memberId) => ({ memberId, ref: { hostId: 'mac', worktreeId: 'k-1' } })),
      },
    },
    teams.members,
  )
  const lang = ctx.chat?.demo?.lang
  const sessions = sampleSessions(lang)
  let tickets: ReturnType<typeof mockTickets> = mockTickets(lang).map((t) => ({ ...t, roomId: channels.rooms[0]?.id }))
  let ticketNo = 47
  seedThreadPrompt(channels, teams)
  let notes: ReviewNote[] = []
  const noteSnap = (next: ReviewNote[]) => {
    notes = next
    emit({ v: 1, type: 'notes.changed', notes })
    return { notes }
  }
  let flows = mockWorkflows(teams.members)
  seedWorkThread(channels, tickets, flows.workflows)
  if (ctx.chat?.demo?.key === 'empty-list') {
    teams = { ...teams, members: teams.members.filter((member) => member.id === teams.assistantBot?.id), teams: [] }
    channels = emptyChannels()
    tickets = []
    flows = { workflows: [], runs: [] }
  }
  const flowSnap = (next: WorkflowsSnapshot = flows) => {
    flows = next
    emit({ v: 1, type: 'workflows.changed', ...flows })
    return { workflows: [...flows.workflows], runs: [...flows.runs] }
  }
  const patchRun = (id: string, f: (r: WorkflowRun) => WorkflowRun) =>
    flowSnap({ ...flows, runs: flows.runs.map((r) => (r.id === id ? f(r) : r)) })
  const ticketSnap = () => {
    const snap = { tickets: [...tickets] }
    emit({ v: 1, type: 'tickets.changed', ...snap })
    return snap
  }
  let remote: RemoteStatus = {
    enabled: true,
    url: 'https://pitter-mac.example.ts.net:47843',
    tailscale: 'ok',
    keepPhoneSize: false,
    restoreMinutes: 5,
  }
  let cloudflare: CloudflareStatus = { enabled: false, tokenSet: false, state: 'off' }
  let devices: DeviceSummary[] = [
    { id: 'd1', name: 'iPhone', createdAt: Date.now() - 86400000, lastSeenAt: Date.now() - 60000 },
  ]
  const emit = (m: ServerMessage) => setTimeout(() => ctx.listeners.forEach((l) => l(m)), 0)
  const watchWork = createMockWork(emit, sessions, lang)
  const scenes = mockScenes(emit)
  let pushOn = false
  let adminLock: AdminLockStatus = { pinSet: true, devices: [] }
  let triesLeft = 5
  const controlledHosts = new Set(['mac'])
  let permission = 'ask'
  const gate = createUnlockGate(sessionStorage)
  /** 폰으로 열면(?device=1) 서버처럼 잠금을 풀어야 관리 기능이 된다. */
  const admin = <T>(run: () => T) =>
    sendAdmin(gate, async () => {
      if (ctx.device && !gate.token()) throw new ApiFailure({ code: 'locked', message: '잠겼다.' })
      return run()
    })
  const connections = createMockConnections(emit, admin, undefined, !!ctx.chat?.demo)
  const files = createMockGit(
    typeof location !== 'undefined' && new URLSearchParams(location.search).has('legacyDiff'),
    !!ctx.chat?.cwd,
  )
  if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('goneGit')) {
    files.git.status = async () => {
      throw new ApiFailure({ code: 'device_error', message: 'git.status: selector_not_found' })
    }
  }
  if (typeof window !== 'undefined' && new URLSearchParams(location.search).has('externalFile')) {
    window.addEventListener(
      'pitter-mock-create-file',
      () => {
        void files.files.create('mac', { worktree: 'k-1', path: 'docs/external.md' })
      },
      { once: true },
    )
  }
  // 시험용 TOML 포맷터. 입력한 명령은 실행하지 않는다.
  files.files.format = async (host, { path, content }) => {
    const config = ctx.sampleProject(host).values.editorFormatter
    if (config?.command !== 'taplo format -' || !config.include.includes(path)) return { kind: 'skipped' }
    return { kind: 'formatted', text: content.replace(/^(\w+)\s*=\s*/gm, '$1 = ') }
  }

  return {
    get settings() {
      return settings
    },
    set settings(value) {
      settings = value
    },
    get teams() {
      return teams
    },
    set teams(value) {
      teams = value
    },
    get channels() {
      return channels
    },
    set channels(value) {
      channels = value
    },
    get tickets() {
      return tickets
    },
    set tickets(value) {
      tickets = value
    },
    get ticketNo() {
      return ticketNo
    },
    set ticketNo(value) {
      ticketNo = value
    },
    get notes() {
      return notes
    },
    set notes(value) {
      notes = value
    },
    noteSnap,
    get flows() {
      return flows
    },
    set flows(value) {
      flows = value
    },
    flowSnap,
    patchRun,
    ticketSnap,
    get remote() {
      return remote
    },
    set remote(value) {
      remote = value
    },
    get cloudflare() {
      return cloudflare
    },
    set cloudflare(value) {
      cloudflare = value
    },
    get devices() {
      return devices
    },
    set devices(value) {
      devices = value
    },
    emit,
    sessions,
    watchWork,
    scenes,
    get pushOn() {
      return pushOn
    },
    set pushOn(value) {
      pushOn = value
    },
    get adminLock() {
      return adminLock
    },
    set adminLock(value) {
      adminLock = value
    },
    get triesLeft() {
      return triesLeft
    },
    set triesLeft(value) {
      triesLeft = value
    },
    controlledHosts,
    get permission() {
      return permission
    },
    set permission(value) {
      permission = value
    },
    gate,
    admin,
    connections,
    files,
  }
}

function seedThreadPrompt(channels: ReturnType<typeof emptyChannels>, teams: ReturnType<typeof mockTeams>) {
  if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('threadPrompt')) {
    applyChannelAction(
      channels,
      { kind: 'post', id: crypto.randomUUID(), roomId: channels.rooms[0]!.id, text: 'Check the report' },
      teams.members,
    )
    const run = channels.runs.at(-1)!
    run.state = 'waiting'
    run.workers = [
      {
        hostId: 'mac',
        worktreeId: 'k-1',
        sessionId: 'a1',
        id: 'check',
        title: 'Report worker',
        agent: 'claude',
        state: 'working',
        asks: true,
      },
    ]
  }
}
