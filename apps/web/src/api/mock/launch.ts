import type { VisibilityFields } from '@pitter/protocol'
import type {
  QuickLibrary,
  CleanupRules,
  LaunchState,
  LaunchModelMenu,
  LaunchDetails,
  LaunchPermission,
  ActionMenu,
  ProjectIntegrations,
  HookState,
  ProjectActionState,
  ProjectPreferences,
} from '@pitter/protocol'

export function createLaunch() {
  const libraries = new Map<string, QuickLibrary>()
  function quick(id: string): QuickLibrary {
    return (
      libraries.get(id) ?? {
        items: [],
        agents: [
          { id: 'codex', name: 'Codex' },
          { id: 'claude', name: 'Claude' },
        ],
      }
    )
  }
  const rulesByHost = new Map<string, CleanupRules>()
  const legacyModes = new Map<string, import('@pitter/protocol').PermissionMode>()
  const defaults = new Map<string, LaunchPermission>()
  const detailsByAgent = new Map<string, LaunchDetails>()
  let version = 0
  function details(id: string, agent: string): LaunchDetails {
    const old = detailsByAgent.get(id + '/' + agent)
    return {
      agent,
      revision: version.toString(16).padStart(64, '0'),
      permissions: {
        base: defaults.get(id) ?? 'ask',
        override: old?.permissions?.override ?? 'default',
        supported:
          agent === 'claude'
            ? ['own', 'ask', 'accept-edits', 'auto', 'full-access']
            : agent === 'antigravity'
              ? ['own', 'ask']
              : ['own', 'ask', 'auto', 'full-access'],
      },
      command: old?.command ?? false,
      arguments: old?.arguments ?? false,
      variables: old?.variables ?? [],
    }
  }
  const discovered = new Set<string>()
  function mockMenu(agent: string, model: string | null, device = false): LaunchModelMenu {
    const ids =
      agent === 'claude'
        ? ['opus', 'sonnet', 'haiku']
        : agent === 'antigravity'
          ? ['gemini-3.8-flash']
          : ['gpt-5.6-sol', 'gpt-5.6-luna']
    if (device) ids.unshift('device-model')
    const options: LaunchModelMenu['options'] = []
    if (agent !== 'antigravity' && model !== 'haiku')
      options.push({
        key: 'effort',
        route: null,
        current: null,
        choices: ['low', 'medium', 'high', ...(model === 'gpt-5.6-sol' ? ['ultra'] : [])].map((value) => ({
          value,
          label: value,
        })),
      })
    if (model === 'opus')
      options.push({
        key: 'fastMode',
        route: null,
        current: null,
        choices: [
          { value: 'true', label: 'On' },
          { value: 'false', label: 'Off' },
        ],
      })
    return { source: device ? 'device' : 'builtin', models: ids.map((id) => ({ id, label: id })), options }
  }
  const launches = new Map<string, LaunchState>()
  function launch(id: string): LaunchState {
    return (
      launches.get(id) ?? {
        defaultAgent: null,
        canChoose: true,
        agents: ['Codex', 'Claude', 'Antigravity'].map((name) => ({
          menu: mockMenu(name.toLowerCase(), null),
          name,
          id: name.toLowerCase(),
          enabled: true,
          model: null,
          effort: null,
        })),
      }
    )
  }
  const bindings = new Map<string, ProjectIntegrations>()
  function projectIntegrations(host: string, id: string): ProjectIntegrations {
    const key = JSON.stringify([host, id])
    const value = bindings.get(key) ?? {
      ghAccount: null,
      defaultJiraProject: null,
      upstream: { owner: 'acme', repo: 'demo' },
      issueSource: { owner: 'acme', repo: 'demo' },
      accounts: {
        capability: 'supported' as const,
        items: [
          { host: 'github.com', user: 'sample-dev', source: 'keyring' as const, active: true },
          { host: 'github.com', user: 'sample-bot', source: 'env' as const, active: false },
        ],
      },
      jira: {
        connected: true,
        items: ['Design', 'Engineering'].map((siteName, i) => ({
          siteName,
          siteId: 'site-' + i,
          id: '42',
          name: 'Demo',
          key: 'DEMO',
        })),
      },
    }
    bindings.set(key, value)
    return value
  }
  const rules = new Map<string, VisibilityFields>()
  function visibility(h: string, id?: string) {
    const empty = { sources: [], custom: {}, builtIn: {} }
    return {
      revision: 'a'.repeat(64),
      fields: rules.get(JSON.stringify([h, id])) ?? empty,
      defaults: id ? (rules.get(JSON.stringify([h, undefined])) ?? empty) : empty,
    }
  }
  const hooks = new Map<string, HookState>()
  const actions = new Map<string, ProjectActionState>()
  const projectMap = new Map<string, ProjectPreferences>()
  function sampleProject(host: string): ProjectPreferences {
    return (
      projectMap.get(host) ?? {
        id: 'demo',
        groupId: 'apps',
        groupName: 'Studio / Apps',
        order: 2,
        formatterAvailable: true,
        git: true,
        cleanup: null,
        values: {
          dictationTerms: [],
          worktreeBaseRef: '',
          worktreeBasePath: '',
          symlinkPaths: [],
          sourceControlAiEnabled: null,
          draft: null,
          useTemplate: null,
          generateDetailsOnOpen: null,
          openAfterCreate: null,
          displayName: 'Demo',
          badgeColor: '#737373',
          setupAgentStartupPolicy: 'start-immediately',
          issueSourcePreference: 'auto',
          forkSyncMode: 'ask',
          externalWorktreeVisibility: null,
          agentWorktreeVisibility: null,
        },
      }
    )
  }

  return {
    libraries,
    quick,
    rulesByHost,
    legacyModes,
    defaults,
    detailsByAgent,
    get version() {
      return version
    },
    set version(value) {
      version = value
    },
    details,
    discovered,
    mockMenu,
    launches,
    launch,
    mockMenus,
    probe,
    bindings,
    projectIntegrations,
    rules,
    visibility,
    hooks,
    actions,
    projectMap,
    sampleProject,
  }
}

const mockMenus = (): ActionMenu[] =>
  ['codex', 'claude'].map((agent) => ({
    agent,
    dynamic: true,
    current: null,
    models: [
      {
        id: agent === 'codex' ? 'demo-model' : 'sonnet',
        label: agent === 'codex' ? 'Demo' : 'Sonnet',
        levels: [
          { id: 'medium', label: 'Medium' },
          { id: 'high', label: 'High' },
        ],
        effort: null,
      },
    ],
  }))
const probe = (menu: ActionMenu): ActionMenu =>
  menu.agent === 'claude'
    ? { ...menu, origin: 'spec' }
    : {
        ...menu,
        origin: 'probe',
        models: [
          {
            id: 'device-model',
            label: 'Device model',
            preferred: true,
            levels: [
              { id: 'medium', label: 'Medium' },
              { id: 'high', label: 'High' },
            ],
            effort: null,
          },
          ...menu.models.filter((m) => m.id !== 'device-model'),
        ],
      }
