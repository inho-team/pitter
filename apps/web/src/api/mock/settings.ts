import { mockPrompt } from '@pitter/app-core/mock-prompt'
import { ProjectDefaults, type DraftLayers, type ProjectPreferences } from '@pitter/protocol'
import { mockHistory } from '../mock-history.js'
import { isLaunchAction } from '@pitter/protocol'
import { type PitterClient } from '../client.js'
import { mergeSettings } from '@pitter/protocol'
import { trees } from './fixtures.js'
import { type MockContext } from './context.js'
import { toolChange } from './tools.js'

export function settingsApi(ctx: MockContext): Pick<PitterClient, 'settings'> {
  const layers: DraftLayers = {}
  return {
    settings: {
      refinePrompt: async (input) => mockPrompt(input),
      templates: async () => structuredClone(layers),
      saveTemplate: async ({ scope, name, draft }) => {
        if (draft) (layers[scope] ??= {})[name] = draft
        else delete layers[scope]?.[name]
        return structuredClone(layers)
      },
      terminalShell: async (id) => ctx.shellInfo(id),
      setTerminalShell: async (id, shell) => {
        ctx.shells.set(id, shell)
        return ctx.shellInfo(id)
      },
      host: async (id) => ctx.preferences(id),
      history: mockHistory(),
      tools: async (id, page) => structuredClone(ctx.catalog(id)[page]),
      changeTool: toolChange(ctx),
      // Settings and the terminal read one list, as on a real server.
      quick: async (id) => ({
        items: (ctx.quickByHost.get(id) ?? []).map(({ repoId, ...item }) =>
          item.kind === 'shell'
            ? { ...item, kind: 'terminal', projectId: repoId ?? null }
            : { ...item, projectId: repoId ?? null },
        ),
        agents: [
          { id: 'codex', name: 'Codex' },
          { id: 'claude', name: 'Claude' },
        ],
      }),
      cleanupReport: async () => ({
        running: false,
        nextRunAt: Date.now() + 3600000,
        runs: [
          {
            trigger: 'hourly',
            startedAt: Date.now() - 60000,
            finishedAt: Date.now() - 59000,
            freedBytes: 4096,
            error: false,
            counts: { kept: 2, removed: 1, archived: 0, failed: 0 },
            rows: [{ repoName: 'Demo', displayName: 'old-branch', outcome: 'removed' }],
          },
        ],
      }),
      cleanup: async (id) =>
        ctx.rulesByHost.get(id) ?? {
          botWorkspaces: { enabled: true },
          merged: { enabled: false },
          unchanged: { enabled: false, afterDays: 1 },
          inactive: { enabled: false, afterDays: 30, action: 'delete' },
          automationRuns: { enabled: false },
          orchestrationWorkers: { enabled: false },
          keepWhen: 'uncommitted',
        },
      previewCleanup: async (_id, { rules, project }) => ({
        kept: 3,
        remove:
          project?.mode !== 'off' && rules.merged.enabled ? [{ project: 'Demo', workspace: 'merged-branch' }] : [],
      }),
      saveCleanup: async (id, { rules, project }) => {
        if (project) {
          ctx.projectMap.set(id, {
            ...ctx.sampleProject(id),
            cleanup:
              project.mode === 'inherit' ? null : project.mode === 'off' ? { mode: 'off' } : { mode: 'custom', rules },
          })
          return rules
        }
        ctx.rulesByHost.set(id, rules)
        return rules
      },
      chatPermissions: async (id) => {
        if (id === 'mini') return { kind: 'legacy', mode: ctx.legacyModes.get(id) ?? 'ask' }
        return {
          kind: 'agents',
          rows: ctx.launch(id).agents.map(({ id: agent, name }) => {
            const { base, override, supported } = ctx.details(id, agent).permissions!
            const mode = override === 'default' ? base : override
            const fellBackFrom = mode !== 'own' && !supported.includes(mode) ? mode : null
            return { name, agent, choice: fellBackFrom ? 'ask' : mode, fellBackFrom }
          }),
        }
      },
      changeChatPermission: async (id, edit) => {
        if (id !== 'mini' || !edit.confirmed || edit.before !== (ctx.legacyModes.get(id) ?? 'ask'))
          throw new Error('changed')
        ctx.legacyModes.set(id, edit.mode)
        return { kind: 'legacy', mode: edit.mode }
      },
      launchDetails: async (id, agent) => ctx.details(id, agent),
      changeLaunchDetails: async (id, e) => {
        const next = ctx.details(id, e.agent)
        if (e.kind === 'defaultPermission') ctx.defaults.set(id, e.choice)
        if (e.kind === 'agentPermission') next.permissions!.override = e.choice
        if (e.kind === 'command' || e.kind === 'arguments') next[e.kind] = !!e.value.trim()
        if (e.kind === 'setVariable') next.variables = [...new Set([...next.variables!, e.name])].sort()
        if (e.kind === 'removeVariable') next.variables = next.variables!.filter((n) => n !== e.name)
        ctx.detailsByAgent.set(id + '/' + e.agent, next)
        ctx.version++
        return ctx.details(id, e.agent)
      },
      launch: async (id, agent, refresh) => {
        const state = structuredClone(ctx.launch(id))
        if (agent && refresh) {
          const current = state.agents.find((a) => a.id === agent)!
          ctx.discovered.add(id + '/' + agent)
          current.menu = { ...ctx.mockMenu(agent, current.model, true), options: current.menu!.options }
          ctx.launches.set(id, state)
        }
        return state
      },
      changeLaunch: async (id, edit) => {
        const next = structuredClone(ctx.launch(id))
        if (edit.kind === 'default') next.defaultAgent = edit.agent
        else {
          const target = next.agents.find((a) => a.id === edit.agent)!
          if (edit.kind === 'model') {
            target.model = edit.model
            target.effort = null
            target.menu = ctx.mockMenu(edit.agent, edit.model, ctx.discovered.has(id + '/' + edit.agent))
          } else if (edit.kind === 'availability') target.enabled = edit.enabled
          else {
            const option = target.menu!.options.find((o) => o.key === (edit.kind === 'effort' ? 'effort' : edit.key))!
            if (edit.kind === 'effort') target.effort = edit.effort
            option.current = edit.kind === 'effort' ? edit.effort : edit.value
          }
        }
        ctx.launches.set(id, next)
        return { ...next }
      },
      ...projectSettings(ctx),
      changeHost: async (id, change) => {
        const state = ctx.preferences(id)
        const { reviewBots, ...patch } = change
        const next = { ...state, values: { ...state.values, ...patch } }
        if (reviewBots) {
          const names = new Set(state.values.reviewBots)
          if (reviewBots.isBot) names.add(reviewBots.author)
          else names.delete(reviewBots.author)
          next.values.reviewBots = [...names].sort()
        }
        ctx.hostPrefs.set(id, next)
        return next
      },
      get: async () => ctx.settings,
      patch: async (p) => (ctx.settings = mergeSettings(ctx.settings, p)),
    },
  }
}

function projectSettings(
  ctx: MockContext,
): Pick<
  PitterClient['settings'],
  | 'gitDefaults'
  | 'actionCatalog'
  | 'visibility'
  | 'changeVisibility'
  | 'projectHooks'
  | 'setupPreview'
  | 'integrations'
  | 'changeBinding'
  | 'syncFork'
  | 'changeHooks'
  | 'projectAction'
  | 'changeAction'
  | 'projects'
  | 'projectCatalog'
  | 'projectSettings'
  | 'saveProjectDefaults'
  | 'registerProject'
  | 'removeProject'
  | 'changeProject'
> {
  const saved = new Map<string, ProjectDefaults>()
  const lists = new Map<string, Map<string, ProjectPreferences>>()
  function list(host: string) {
    let items = lists.get(host)
    const first = ctx.sampleProject(host)
    if (!items) {
      items = new Map([
        [first.id, first],
        [
          'notes',
          { ...first, id: 'notes', order: 3, values: { ...first.values, displayName: 'Notes', badgeColor: '#39785c' } },
        ],
      ])
      lists.set(host, items)
    }
    if (items.has(first.id)) items.set(first.id, first)
    return items
  }
  return {
    gitDefaults: async (h, { action }) => ({
      enabled: h === 'mac',
      ...(action
        ? {
            fields:
              action === 'fixChecks'
                ? {
                    agentId: 'codex',
                    commandInputTemplate: '{basePrompt}',
                    surface: 'chat' as const,
                    agentArgs: '--verbose',
                  }
                : {},
            permission: 'ask' as const,
          }
        : {}),
    }),
    actionCatalog: async (h, { id, action, agent }) =>
      ctx.probe(
        (ctx.actions.get(JSON.stringify([h, id, action]))?.menus ?? ctx.mockMenus()).find((m) => m.agent === agent)!,
      ),
    visibility: async (h, id) => ctx.visibility(h, id),
    changeVisibility: async (h, e) => {
      ctx.rules.set(JSON.stringify([h, e.id]), e.fields)
      return ctx.visibility(h, e.id)
    },
    projectHooks: async (h, id) =>
      ctx.hooks.get(JSON.stringify([h, id])) ?? {
        fields: { setupRunPolicy: 'run-by-default', commandSourcePolicy: 'auto', setup: '', archive: '' },
        revision: 'a'.repeat(64),
        sharedFile: true,
      },
    setupPreview: async () => ({
      command: 'echo setup',
      revision: 'a'.repeat(64),
      approvedSetupHash: 'b'.repeat(64),
    }),
    integrations: async (h, q) => ctx.projectIntegrations(h, q.id),
    changeBinding: async (h, q) => {
      const state = { ...ctx.projectIntegrations(h, q.id), [q.key]: q.value }
      ctx.bindings.set(JSON.stringify([h, q.id]), state)
      return state
    },
    syncFork: async () => ({ status: 'synced', ahead: 0, behind: 3, branchName: 'main' }),
    changeHooks: async (h, edit) => {
      const state = { fields: edit.fields, revision: 'b'.repeat(64), sharedFile: true }
      ctx.hooks.set(JSON.stringify([h, edit.id]), state)
      return state
    },
    projectAction: async (h, { id, action }) =>
      ctx.actions.get(JSON.stringify([h, id, action])) ?? {
        fields: {},
        ...(!isLaunchAction(action) ? { menus: ctx.mockMenus() } : {}),
        revision: 'a'.repeat(64),
        boundAgent: false,
        boundArgs: false,
      },
    changeAction: async (h, { id, action, fields, model, verifyCatalog }) => {
      const menus = (ctx.actions.get(JSON.stringify([h, id, action]))?.menus ?? ctx.mockMenus())
        .map((m) => (verifyCatalog && m.agent === fields.agentId ? ctx.probe(m) : m))
        .map((m) =>
          !model || m.agent !== fields.agentId
            ? m
            : {
                ...m,
                current: model.id,
                models: m.models.map((v) =>
                  v.id === model.id && model.effort !== undefined ? { ...v, effort: model.effort } : v,
                ),
              },
        )
      const state = {
        ...(!isLaunchAction(action) ? { menus } : {}),
        fields,
        revision: 'b'.repeat(64),
        boundAgent: false,
        boundArgs: false,
      }
      const catalog = menus.find((m) => m.origin === 'probe')
      const saved = {
        ...state,
        ...(!isLaunchAction(action)
          ? {
              menus: menus.map((m) => {
                const entry = { ...m }
                delete entry.origin
                return entry
              }),
            }
          : {}),
      }
      ctx.actions.set(JSON.stringify([h, id, action]), saved)
      return { ...saved, ...(catalog ? { catalog } : {}) }
    },
    projects: async (id) => [...list(id).values()],
    projectCatalog: async (host) => ({
      projects: [...list(host).values()].map(({ id, values }) => ({
        id,
        name: values.displayName,
        folders: [{ id, name: values.displayName }],
      })),
      teams: ctx.teams.teams,
      bots: ctx.teams.members,
      canRegister: true,
    }),
    projectSettings: async (host, id) => {
      const defaults = saved.get(JSON.stringify([host, id])) ?? {}
      return { defaults, effective: { access: 'ask', ...defaults } }
    },
    saveProjectDefaults: async (host, id, input) => {
      const defaults = ProjectDefaults.parse(input)
      saved.set(JSON.stringify([host, id]), defaults)
      return defaults
    },
    registerProject: async (host, path) => {
      const id = 'sample-' + crypto.randomUUID()
      const sample = ctx.sampleProject(host)
      const displayName = path.split(/[\\/]/).filter(Boolean).pop() || 'Project'
      list(host).set(id, { ...sample, id, values: { ...sample.values, displayName } })
      return { id }
    },
    removeProject: async (host, id) => {
      list(host).delete(id)
      return { id }
    },
    changeProject: async (id, { id: key, updates }) => {
      const p = list(id).get(key)
      if (!p) throw new Error('Choose a project folder.')
      const next = { ...p, values: { ...p.values, ...updates } }
      if (key !== 'demo') {
        list(id).set(key, next)
        return next
      }
      if (updates.repoIcon !== undefined || updates.badgeColor) {
        const target = trees[id]?.find((r) => r.id === 'krill')
        if (target) {
          if (updates.repoIcon === null) delete target.repoIcon
          else if (updates.repoIcon) target.repoIcon = updates.repoIcon
          target.badgeColor = next.values.badgeColor
          ctx.emit({ v: 1, type: 'tree.changed', hostId: id })
        }
      }
      ctx.projectMap.set(id, next)
      return next
    },
  }
}
