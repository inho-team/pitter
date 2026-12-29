import { isDeepStrictEqual } from 'node:util'
import {
  HostPreferences,
  hostPreferenceKeys,
  type HostPreferenceChange,
  type QuickChange,
  type QuickCommand,
} from '@pitter/protocol'
import type { OrcaConnection } from '../orca/client.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import type { Store } from '../storage/store.js'
import type { LocalProjects } from '../projects/local-projects.js'
import type { LocalSessionPort } from './local-session-port.js'
import { localLaunch } from './local-launch.js'
import { localProjectSettings } from './local-project-settings.js'
import { localTools } from './local-tools.js'
import type { LocalCleanup } from './local-cleanup.js'
import { invalid } from './settings-error.js'

// Bind only the paired adapter. Local services have no connection argument.
function bind<T extends Record<string, (conn: OrcaConnection, ...args: never[]) => unknown>>(
  service: T,
  conn: OrcaConnection,
) {
  return Object.fromEntries(Object.entries(service).map(([key, fn]) => [key, fn.bind(service, conn)])) as {
    [K in keyof T]: T[K] extends (conn: OrcaConnection, ...args: infer A) => infer R ? (...args: A) => R : never
  }
}
export function pairedSettings(deps: OrcaDeps, conn: OrcaConnection) {
  return {
    tools: bind(deps.deviceTools, conn),
    quick: bind(deps.quickLibrary, conn),
    cleanup: bind(deps.cleanupRules, conn),
    launch: bind(deps.launchPreferences, conn),
    projects: bind(deps.projectPreferences, conn),
    preferences: bind(deps.hostPreferences, conn),
  }
}

function device(store: Store) {
  const key = 'localPreferences'
  const get = () => ({
    values: HostPreferences.parse(
      store.getSetting(key, { notifications: true, reviewBots: [], externalTrees: 'hide', agentSurface: 'chat' }),
    ),
    writable: hostPreferenceKeys,
  })
  function patch({ reviewBots, ...change }: HostPreferenceChange) {
    const values = { ...get().values, ...change }
    if (reviewBots) {
      const bots = new Set(values.reviewBots)
      if (reviewBots.isBot) bots.add(reviewBots.author)
      else bots.delete(reviewBots.author)
      values.reviewBots = [...bots]
    }
    if (!HostPreferences.safeParse(values).success) invalid()
    store.setSetting(key, values)
    return get()
  }
  return { get, patch }
}
function commands(store: Store, projects: LocalProjects, launch: ReturnType<typeof localLaunch>) {
  const key = 'localQuickCommands'
  const items = () => store.getSetting<QuickCommand[]>(key, [])
  const get = async () => ({ agents: await launch.available(), items: items() })
  async function change({ before, next }: QuickChange) {
    const agents = await launch.available()
    if (next?.kind === 'agent' && !agents.some((a) => a.id === next.agent)) invalid()
    if (next?.projectId && !(await projects.list()).repos.some((r) => r.id === next.projectId)) invalid()
    const rows = items()
    const index = rows.findIndex((r) => r.id === (before ?? next)?.id)
    if (!isDeepStrictEqual(before, rows[index] ?? null)) invalid()
    if (next) rows[index < 0 ? rows.length : index] = next
    else rows.splice(index, 1)
    store.setSetting(key, rows)
    return { agents, items: rows }
  }
  return { get, change }
}
export function localSettings(
  store: Store,
  projects: LocalProjects,
  cleanup: LocalCleanup,
  sessions?: LocalSessionPort,
) {
  const launch = localLaunch(store, sessions)
  return {
    preferences: device(store),
    quick: commands(store, projects, launch),
    launch,
    projects: localProjectSettings(store, projects, sessions),
    cleanup,
    tools: localTools(store, projects, launch),
  }
}
