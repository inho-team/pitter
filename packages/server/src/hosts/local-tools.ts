import { providerAccounts } from './local-provider-accounts.js'
import { linearWorkspace, taskFilter, taskRepositories, type TaskSources } from './local-task-filters.js'
import { notify } from './mcp-state.js'
import { plugins } from './local-plugins.js'
import type { ToolChange, ToolData, ToolPage, BrowserProfile } from '@pitter/protocol'
import type { Store } from '../storage/store.js'
import type { LocalProjects } from '../projects/local-projects.js'
import type { localLaunch } from './local-launch.js'
import { mcpPage } from './local-mcp.js'
import { invalid } from './settings-error.js'

export function localTools(
  store: Store,
  projects: LocalProjects,
  launch: ReturnType<typeof localLaunch>,
  sources: TaskSources = { repositories: () => taskRepositories(projects), linear: linearWorkspace },
) {
  const installed = async () => (await launch.available()).map((agent) => agent.id)
  async function get(page: ToolPage): Promise<ToolData> {
    switch (page) {
      case 'mcp':
        return mcpPage(store, projects)
      case 'plugins':
        return plugins(store, projects)
      case 'profiles':
        return {
          page,
          items: store
            .getSetting<BrowserProfile[]>('browser.profiles', [])
            .filter((p) => !p.owner)
            .map(({ id, name }) => ({ id, name, scope: 'isolated', managed: false })),
        }
      case 'taskRepos':
      case 'taskTeams':
        return taskFilter(store, sources, page)
      case 'providers':
        return providerAccounts(store, await installed())
      default:
        invalid()
    }
  }
  async function change(edit: ToolChange): Promise<ToolData> {
    switch (edit.kind) {
      case 'pluginCatalogAdd':
      case 'pluginCatalogRemove':
      case 'pluginRefresh':
      case 'pluginSystem':
      case 'plugin':
      case 'pluginInstall':
      case 'pluginApprove':
      case 'pluginCancel':
      case 'pluginAction':
        return plugins(store, projects, edit).finally(() => notify(store))
      case 'taskSelection':
        return taskFilter(store, sources, edit.page, edit)
      case 'moveProvider':
      case 'pauseProvider':
        return providerAccounts(store, await installed(), edit)
      case 'mcpManage':
      case 'shared':
      case 'agent':
      case 'workspace':
        return mcpPage(store, projects, edit)
      default:
        invalid()
    }
  }
  return { get, change }
}
