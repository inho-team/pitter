import type { TerminalRunning, HostUsage, PitterSettings, SettingsPatch } from '@pitter/protocol'
import { DEFAULT_SETTINGS, mergeSettings } from '@pitter/protocol'
import { type PitterClient } from '../src/api/client.js'

export function fakePreferences() {
  const settingsCalls: SettingsPatch[] = []
  /** 서버에 맡긴 파일. */
  const held: File[] = []
  const usageCalls: string[] = []
  const ext: {
    settings: PitterSettings
    settingsFail?: Error
    holdFail?: Error
    usage: Record<string, HostUsage | Error>
    pushOn: boolean
    running: TerminalRunning
  } = { settings: DEFAULT_SETTINGS, usage: {}, pushOn: false, running: { state: 'idle' } }
  const pushCalls: string[] = []
  const api = {
    push: {
      status: async () => ({ publicKey: 'B' + 'A'.repeat(86), subscribed: ext.pushOn }),
      subscribe: async () => {
        pushCalls.push('subscribe')
        ext.pushOn = true
        return { publicKey: 'B' + 'A'.repeat(86), subscribed: true }
      },
      unsubscribe: async () => {
        pushCalls.push('unsubscribe')
        ext.pushOn = false
        return { publicKey: 'B' + 'A'.repeat(86), subscribed: false }
      },
      test: async () => {
        pushCalls.push('test')
      },
    },
    terminalFile: async (_h, _w, file) => ({ path: `/tmp/pitter/${file.name}` }),
    terminalRunning: async () => ext.running,
    holdFile: async (file) => {
      held.push(file)
      if (ext.holdFail) throw ext.holdFail
      return { id: `00000000-0000-4000-8000-00000000000${held.length}` }
    },
    settings: {
      terminalShell: async () => ({ windows: false, shell: null, provider: 'daemon', choices: [] }),
      setTerminalShell: async () => {
        throw new Error('unsupported')
      },
      host: async () => ({ values: {}, writable: [] }),
      history: async () => ({ stats: null }),
      tools: async () => ({ page: 'profiles', items: [] }),
      changeTool: async () => ({ page: 'profiles', items: [] }),
      quick: async () => ({ items: [], agents: [] }),
      changeQuick: async () => ({ items: [], agents: [] }),
      cleanup: async () => {
        throw new Error('no rules')
      },
      cleanupReport: async () => ({ runs: [], running: false, nextRunAt: null }),
      previewCleanup: async () => ({ kept: 0, remove: [] }),
      saveCleanup: async (_, draft) => draft.rules,
      chatPermissions: async () => ({ kind: 'unavailable' }),
      changeChatPermission: async () => {
        throw new Error('unused')
      },
      launchDetails: async (_, agent) => ({ agent, revision: 'a'.repeat(64) }),
      changeLaunchDetails: async () => {
        throw new Error('missing agent')
      },
      launch: async () => ({ defaultAgent: null, canChoose: false, agents: [] }),
      changeLaunch: async () => Promise.reject(new Error('missing agent')),
      refinePrompt: async () => null,
      templates: async () => ({}),
      saveTemplate: async () => ({}),
      projects: async () => [],
      projectCatalog: async () => ({ projects: [], teams: [], bots: [], canRegister: false }),
      projectSettings: async () => ({ defaults: {}, effective: {} }),
      saveProjectDefaults: async (_, __, values) => values,
      registerProject: async (_, path) => ({ id: path }),
      removeProject: async (_, id) => ({ id }),
      visibility: async () => Promise.reject(new Error()),
      changeVisibility: async () => Promise.reject(new Error()),
      projectHooks: async () => ({
        revision: 'a'.repeat(64),
        fields: { setupRunPolicy: 'ask', commandSourcePolicy: 'auto', setup: '', archive: '' },
      }),
      setupPreview: async () => ({
        command: 'echo setup',
        revision: 'a'.repeat(64),
        approvedSetupHash: 'b'.repeat(64),
      }),
      integrations: async () => ({ ghAccount: null, defaultJiraProject: null, upstream: null }),
      changeBinding: async () => ({ ghAccount: null, defaultJiraProject: null, upstream: null }),
      syncFork: async () => ({ status: 'up-to-date' as const, ahead: 0, behind: 0 }),
      changeHooks: async (_h, edit) => ({ revision: 'b'.repeat(64), fields: edit.fields }),
      gitDefaults: async () => ({ enabled: null }),
      actionCatalog: async (_h, q) => ({
        agent: q.agent,
        origin: 'spec' as const,
        dynamic: true,
        models: [],
        current: null,
      }),
      projectAction: async () => ({ fields: {}, revision: 'a'.repeat(64), boundAgent: false, boundArgs: false }),
      changeAction: async (_id, edit) => ({
        fields: edit.fields,
        revision: 'b'.repeat(64),
        boundAgent: false,
        boundArgs: false,
      }),

      changeProject: async () => {
        throw new Error('missing project')
      },
      changeHost: async () => ({ values: {}, writable: [] }),
      get: async () => ext.settings,
      patch: async (p) => {
        settingsCalls.push(p)
        if (ext.settingsFail) throw ext.settingsFail
        ext.settings = mergeSettings(ext.settings, p)
        return ext.settings
      },
    },
    usage: async (hostId, refresh) => {
      usageCalls.push(`${hostId}:${refresh ? 1 : 0}`)
      const u = ext.usage[hostId]
      if (u instanceof Error) throw u
      return u ?? { hostId, engines: [] }
    },
  } satisfies Partial<PitterClient>
  return { api, controls: { ext, settingsCalls, held, usageCalls, pushCalls } }
}
