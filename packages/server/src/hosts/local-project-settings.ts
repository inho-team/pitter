import {
  ProjectActionEdit,
  ProjectChange,
  GitDefaultsQuery,
  LaunchAgent,
  ActionCatalogQuery,
  type GitDefaults,
} from '@pitter/protocol'
import { projectIntegrations } from './local-project-integrations.js'
import type { ProjectServices } from './local-project-github.js'
import { savedLaunch } from './local-launch.js'
import { approveOptions } from '../projects/local-project-options.js'
import { DEFAULT_PROFILE, type BrowserPrefs, type BrowserProfile } from '@pitter/protocol'
import { PREFS_KEY } from '../shared/browser-key.js'
import { isDeepStrictEqual } from 'node:util'
import type {
  ActionMenu,
  ProjectPreferences,
  ProjectActionQuery,
  ProjectActionState,
  VisibilityState,
  VisibilityEdit,
  VisibilityFields,
} from '@pitter/protocol'
import { sha256 } from '../projects/git-contents.js'
import { override } from './local-cleanup.js'
import type { LocalProjects } from '../projects/local-projects.js'
import type { Store } from '../storage/store.js'
import type { LocalSessionPort } from './local-session-port.js'
import { invalid } from './settings-error.js'

function projectActions(
  store: Store,
  projects: LocalProjects,
  sessions?: Pick<LocalSessionPort, 'available' | 'models'>,
) {
  const key = ({ id, action }: ProjectActionQuery) => 'localAction.' + id + '.' + action
  function state(q: ProjectActionQuery): ProjectActionState {
    const fields = store.getSetting<ProjectActionState['fields']>(key(q), {})
    const catalog = store.getSetting<ActionMenu | null>(key(q) + '.menu', null)
    return {
      fields,
      ...(catalog ? { catalog } : {}),
      boundArgs: false,
      boundAgent: false,
      revision: sha256(JSON.stringify([key(q), fields, catalog])),
    }
  }
  async function action(q: ProjectActionQuery) {
    await projects.repository(q.id)
    return state(q)
  }
  async function actionCatalog(q: ActionCatalogQuery): Promise<ActionMenu> {
    ActionCatalogQuery.parse(q)
    if ((await action(q)).revision !== q.revision || !(await sessions?.available())?.includes(q.agent)) invalid()
    const models = await sessions!.models(q.agent)
    const current = state(q)
    if (current.revision !== q.revision) invalid()
    const selected = current.catalog?.agent === q.agent ? current.catalog : null
    return {
      agent: q.agent,
      origin: 'probe',
      dynamic: true,
      current: selected?.current ?? null,
      models: models.map((m) => ({
        id: m.id,
        label: m.label,
        preferred: m.isDefault,
        effort: selected?.models.find((item) => item.id === m.id)?.effort ?? m.defaultEffort ?? null,
        levels: m.efforts.map((e) => ({ id: e.value, label: e.label })),
      })),
    }
  }
  return {
    action,
    actionCatalog,
    async gitDefaults(input: GitDefaultsQuery): Promise<GitDefaults> {
      const { action } = GitDefaultsQuery.parse(input)
      const agents = (await sessions?.available()) ?? []
      const saved = savedLaunch(store)
      const enabled = agents.length ? null : false
      if (!action) return { enabled }
      const agentId =
        saved.defaultAgent && agents.includes(saved.defaultAgent) ? LaunchAgent.parse(saved.defaultAgent) : null
      const model = saved.agents.find((a) => a.id === agentId)?.model
      const prefs = store.getSetting<{ agentSurface?: string }>('localPreferences', {})
      return {
        enabled,
        permission: 'ask',
        fields: { agentId, surface: prefs.agentSurface === 'terminal' ? 'terminal' : 'chat' },
        ...(model ? { model } : {}),
      }
    },
    async changeAction(input: ProjectActionEdit) {
      const edit = ProjectActionEdit.parse(input)
      const { agentId } = edit.fields
      if (agentId && !(await sessions?.available())?.includes(agentId)) invalid()
      const before = await action(edit)
      if (before.revision !== edit.revision) invalid()
      let menu = before.catalog?.agent === agentId ? (before.catalog ?? null) : null
      if (edit.model && agentId) {
        menu = null
        if (edit.model.id) {
          const list = await actionCatalog({
            id: edit.id,
            action: edit.action,
            agent: agentId,
            revision: edit.revision,
          })
          const model = list.models.find((m) => m.id === edit.model?.id)
          const effort = edit.model.effort
          if (!model || (effort != null && !model.levels.some((e) => e.id === effort))) invalid()
          if (effort !== undefined) model.effort = effort
          menu = { ...list, current: model.id }
        }
      }
      store.transaction(() => {
        if (state(edit).revision !== edit.revision) invalid()
        store.setSetting(key(edit), edit.fields)
        store.setSetting(key(edit) + '.menu', menu)
      })
      return state(edit)
    },
  }
}
function visibilitySettings(store: Store, projects: LocalProjects) {
  const key = (id?: string) => 'localVisibility.' + (id ?? 'global')
  const empty: VisibilityFields = { sources: [], builtIn: {}, custom: {} }
  async function visibility(id?: string): Promise<VisibilityState> {
    if (id) await projects.repository(id)
    const defaults = store.getSetting(key(), empty)
    const fields = store.getSetting(key(id), empty)
    return { defaults, fields, revision: sha256(JSON.stringify([id, fields, defaults])) }
  }
  return {
    visibility,
    async changeVisibility({ id, fields, revision }: VisibilityEdit) {
      if (
        (await visibility(id)).revision !== revision ||
        new Set(fields.sources.map((s) => s.id)).size !== fields.sources.length
      )
        invalid()
      store.setSetting(key(id), fields)
      return visibility(id)
    },
  }
}

export function localProjectSettings(
  store: Store,
  projects: LocalProjects,
  sessions?: Pick<LocalSessionPort, 'available' | 'models'>,
  services?: ProjectServices,
) {
  const browser = () => store.getSetting<Partial<BrowserPrefs>>(PREFS_KEY, {})
  function setProfile(id: string, profile: string | null) {
    const prefs = browser()
    if (
      profile &&
      profile !== DEFAULT_PROFILE &&
      !store.getSetting<BrowserProfile[]>('browser.profiles', []).some((p) => !p.owner && p.id === profile)
    )
      invalid()
    const projects = { ...prefs.projects }
    if (profile) projects[id] = profile
    else delete projects[id]
    store.setSetting(PREFS_KEY, { ...prefs, projects })
  }
  async function list(): Promise<ProjectPreferences[]> {
    const { repos } = await projects.list()
    const profiles = browser().projects
    return repos
      .filter((r) => !r.hidden)
      .map((r) => ({
        ...(r.groupId && r.groupName ? { groupId: r.groupId, groupName: r.groupName } : {}),
        id: r.id,
        git: !r.folderOnly,
        formatterAvailable: true,
        cleanup: override(store, r.id),
        values: {
          displayName: r.name,
          badgeColor: '#64748b',
          repoIcon: null,
          setupAgentStartupPolicy: 'wait-for-setup',
          issueSourcePreference: 'auto',
          forkSyncMode: 'ask',
          externalWorktreeVisibility: null,
          agentWorktreeVisibility: null,
          ...(!r.folderOnly
            ? {
                worktreeBaseRef: r.worktreeBaseRef ?? '',
                dictationTerms: [],
                symlinkPaths: [],
                worktreeBasePath: '',
                sourceControlAiEnabled: null,
                draft: null,
                useTemplate: null,
                generateDetailsOnOpen: null,
                openAfterCreate: null,
              }
            : {}),
          ...projects.preferences(r.id),
          browserProfileId: profiles?.[r.id] ?? null,
        },
      }))
  }
  async function change(input: ProjectChange) {
    const { id, updates, previousLinks, previousTerms } = ProjectChange.parse(input)
    if (updates.worktreeBaseRef && !(await projects.refs(id, '')).refs.includes(updates.worktreeBaseRef)) invalid()
    const row = (await list()).find((r) => r.id === id)
    if (!row) invalid()
    if (
      !row.git &&
      ![
        'displayName',
        'badgeColor',
        'repoIcon',
        'setupAgentStartupPolicy',
        'browserProfileId',
        'editorFormatter',
      ].includes(Object.keys(updates)[0]!)
    )
      invalid()
    const repo = (await projects.list()).repos.find((r) => r.id === id)
    if (!repo) invalid()
    const current = projects.preferences(id)
    if (previousLinks && !isDeepStrictEqual(previousLinks, current.symlinkPaths ?? [])) invalid()
    if (previousTerms && !isDeepStrictEqual(previousTerms, current.dictationTerms ?? [])) invalid()
    if (updates.browserProfileId !== undefined) setProfile(id, updates.browserProfileId)
    else
      store.transaction(() => {
        try {
          approveOptions(store, repo, updates)
        } catch {
          invalid()
        }
        store.setSetting('localProject.' + id, { ...current, ...updates })
      })
    return { ...row, values: { ...row.values, ...current, ...updates } }
  }
  return {
    list,
    change,
    ...projectActions(store, projects, sessions),
    ...visibilitySettings(store, projects),
    ...projectIntegrations(store, projects, services),
    hooks: (id: string) => projects.hooks.read(id),
    setupPreview: projects.hooks.preview.bind(projects.hooks),
    changeHooks: projects.hooks.save.bind(projects.hooks),
  }
}
