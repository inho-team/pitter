import {
  ENGINES,
  ProjectDefaults,
  type ProjectCatalog,
  type ProjectSettings,
  type TeamsSnapshot,
} from '@pitter/protocol'
import type { Context, Hono } from 'hono'
import type { HostsService } from '../hosts/hosts-service.js'
import type { SettingsStore } from '../hosts/settings-routes.js'
import { ProjectDefaultsStore } from '../projects/project-defaults.js'
import { resolveProjectDefaults } from '../projects/resolve-project-defaults.js'
import { canonicalProject, identity } from '../projects/local-projects.js'
import * as z from 'zod'

type Options = {
  approveLocalProject?: ((path: string) => Promise<boolean>) | undefined
  store: SettingsStore
  teams: { snapshot(): TeamsSnapshot }
  unlocked?: (c: Context) => boolean
  phoneClient?: boolean
}

export function mountProjectHub(app: Hono, hosts: HostsService, options: Options) {
  const path = '/api/v1/hosts/:id/project-hub'
  const directory = () => options.teams.snapshot()
  const settings = new ProjectDefaultsStore(options.store, hosts, directory)
  const allowed = (c: Context) => !options.phoneClient || options.unlocked?.(c)
  const handle = (run: (c: Context, hostId: string) => Promise<object>) => async (c: Context) => {
    c.header('Cache-Control', 'no-store')
    if (!allowed(c)) return c.json({ code: 'locked', message: 'The remote admin lock must be opened.' }, 403)
    try {
      return c.json(await run(c, c.req.param('id')!))
    } catch {
      return c.json({ code: 'bad_request', message: 'Check the project settings and try again.' }, 400)
    }
  }
  app.get(
    path,
    handle(async (_, hostId) => {
      const { repos, worktrees } = await hosts.worktrees(hostId)
      const { teams, members } = directory()
      return {
        projects: repos
          .filter((p) => !p.hidden)
          .map(({ id, name }) => ({
            id,
            name,
            folders: worktrees.filter((w) => w.repoId === id).map((w) => ({ id: w.id, name: w.displayName })),
          })),
        teams: teams.map(({ id, name, memberIds }) => ({ id, name, memberIds })),
        bots: members.map(({ id, name }) => ({ id, name })),
        canRegister: !!options.approveLocalProject,
      } satisfies ProjectCatalog
    }),
  )
  const scope = (c: Context, hostId: string) => ({ hostId, projectId: c.req.param('project')! })
  app.post(
    path,
    handle(async (c, hostId) => {
      const local = hosts.localProjects(hostId)
      if (!local || !options.approveLocalProject) throw new Error()
      const input = z.strictObject({ path: z.string().min(1).max(4096) }).parse(await c.req.json())
      if (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(input.path)) throw new Error()
      const root = await canonicalProject(input.path)
      const expected = await identity(root)
      if (
        !(await options.approveLocalProject(root)) ||
        c.req.raw.signal.aborted ||
        !allowed(c) ||
        hosts.localProjects(hostId) !== local ||
        (await canonicalProject(root)) !== root
      )
        throw new Error()
      const { id } = await local.register(root, expected)
      return { id }
    }),
  )
  app.delete(
    path + '/:project',
    handle(async (c, hostId) => {
      const local = hosts.localProjects(hostId)
      const target = scope(c, hostId)
      if (!local || !(await local.list()).repos.some((p) => p.id === target.projectId && !p.hidden)) throw new Error()
      local.unregister(target.projectId)
      return { id: target.projectId }
    }),
  )
  app.get(
    path + '/:project',
    handle(async (c, hostId) => {
      const target = scope(c, hostId)
      const launch = await hosts.preferencesFor(hostId).launch.get()
      const { defaults, catalog } = await settings.load(target)
      const { teams, members } = directory()
      const team = teams.find((t) => t.id === defaults.teamId)
      const leadId = defaults.leadId ?? team?.leadId
      const bot = members.find((m) => m.id === leadId && (!team || team.memberIds.includes(m.id)))
      const space = team?.defaultSpace
      const folder =
        space?.hostId === hostId &&
        catalog.worktrees.find((w) => w.repoId === target.projectId && w.id === space.worktreeId)
      const engine = ENGINES.find((key) => key === (defaults.engine ?? bot?.engine ?? launch.defaultAgent))
      const agent = launch.agents.find((a) => a.enabled && a.id === engine)
      const effective = resolveProjectDefaults(
        defaults,
        { ...(bot && { leadId: bot.id }), ...(folder && { worktreeId: folder.id }) },
        bot ? { engine: bot.engine, model: bot.model, effort: bot.effort, instructions: bot.instructions } : {},
        { engine, model: agent?.model ?? undefined, effort: agent?.effort ?? undefined, access: 'ask' },
      )
      return { defaults, effective } satisfies ProjectSettings
    }),
  )
  app.put(
    path + '/:project',
    handle(async (c, hostId) => {
      const defaults = ProjectDefaults.parse(await c.req.json())
      await settings.replace(scope(c, hostId), defaults)
      return defaults
    }),
  )
}
