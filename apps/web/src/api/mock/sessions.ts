import type { AgentItem, ServerMessage } from '@pitter/protocol'
import { type MockChat } from '../mock-chat.js'
import { type TerminalShellInfo, type ShellChoice, type HostPreferenceState } from '@pitter/protocol'

export function createSessions(ctx: { chat: MockChat | undefined }) {
  let waitingPane: string | undefined
  const launched = new Map<string, string>()
  const started = new Map<string, { text: string; model?: string; effort?: string }>()
  const quickByHost = new Map<string, import('@pitter/protocol').SavedQuickCommand[]>()
  const listeners = new Set<(m: ServerMessage) => void>()
  let pageCounter = 0
  let n = 10
  const watches = new Map<string, ReturnType<typeof setTimeout>>()
  const terminalOptions = new Map<string, { model: string; effort: string }>()
  const heldNames = new Map<string, string>()
  const publishedAt = new Map<string, number>()
  const stopped = new Set<string>()
  const terminalChats = new Map<string, AgentItem[]>()
  let queue = ctx.chat?.queue
  const shells = new Map<string, ShellChoice>()
  function shellInfo(id: string): TerminalShellInfo {
    return id === 'win'
      ? {
          provider: 'daemon',
          windows: true,
          supportsWslDistro: true,
          ...(shells.get(id) ?? { shell: null }),
          choices: ['powershell.exe', 'pwsh.exe', 'cmd.exe', 'git-bash', 'wsl.exe'],
        }
      : id === 'mac'
        ? {
            provider: 'daemon',
            windows: false,
            choices: [],
            posixShells: ['/bin/zsh', '/bin/bash', '/opt/homebrew/bin/fish'],
            ...(shells.get(id) ?? { shell: null }),
          }
        : { provider: 'daemon', windows: false, shell: null, choices: [] }
  }
  const hostPrefs = new Map<string, HostPreferenceState>()
  function preferences(id: string): HostPreferenceState {
    const existing = hostPrefs.get(id)
    if (existing) return existing
    const values: HostPreferenceState['values'] = {
      autoName: id === 'mac',
      agentSurface: 'chat',
      inheritShell: true,
      shellNames: [],
      agentStatus: true,
      subagentNavigation: true,
      idleMinutes: 30,
      autoContinue: true,
      backgroundCompaction: false,
      botFollowUps: 'queue',
      nestedWorkspaces: true,
      refreshBase: false,
      reviewBots: [],
      refreshReviews: 'default',
      darkPalette: 'Ghostty Default Style Dark',
      lightPalette: 'Builtin Tango Light',
      separateLightTheme: true,
      externalTrees: 'hide',
      resumeChats: true,
      deleteChats: false,
      deleteTranscripts: false,
      googleSignIn: 'auto',
      minimaxGroup: '',
      minimaxModels: 'general',
      minimaxRegion: 'overseas',
      zcodeSite: 'zai',
      notifications: true,
      workComplete: true,
      needsInput: true,
      terminalBell: false,
      branchPrefix: 'none',
      workspaceDir: '',
      customPrefix: '',
      switchAccounts: false,
      shareHistory: false,
      workerDepth: 4,
    }
    const state = {
      values,
      writable: Object.keys(values).filter((k) => k !== 'workerDepth') as HostPreferenceState['writable'],
    }
    hostPrefs.set(id, state)
    return state
  }

  return {
    get waitingPane() {
      return waitingPane
    },
    set waitingPane(value) {
      waitingPane = value
    },
    launched,
    started,
    quickByHost,
    listeners,
    get pageCounter() {
      return pageCounter
    },
    set pageCounter(value) {
      pageCounter = value
    },
    get n() {
      return n
    },
    set n(value) {
      n = value
    },
    watches,
    terminalOptions,
    heldNames,
    publishedAt,
    stopped,
    terminalChats,
    get queue() {
      return queue
    },
    set queue(value) {
      queue = value
    },
    shells,
    shellInfo,
    hostPrefs,
    preferences,
  }
}
