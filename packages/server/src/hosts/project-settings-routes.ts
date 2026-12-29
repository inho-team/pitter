import { settingsError } from './settings-error.js'
import { VisibilityQuery, VisibilityEdit } from '@pitter/protocol'
import {
  GitDefaultsQuery,
  ActionCatalogQuery,
  BindingEdit,
  IntegrationQuery,
  SyncProjectFork,
  SetupQuery,
  ReadHooks,
  EditHooks,
  ProjectActionQuery,
  ProjectActionEdit,
  ProjectChange,
  type ApiError,
} from '@pitter/protocol'
import type { Hono } from 'hono'
import type { HostsService } from './hosts-service.js'
export function mountProjectSettingsRoutes(app: Hono, hosts: HostsService) {
  const path = '/api/v1/hosts/:id/project-preferences'
  app.post(`${path}/visibility`, async (c) => {
    c.header('Cache-Control', 'no-store')
    try {
      const { id } = VisibilityQuery.parse(await c.req.json())
      const { projects } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await projects.visibility(id))
    } catch {
      return c.json({ code: 'bad_request', message: 'Could not read the display rules.' }, 400)
    }
  })
  app.patch(`${path}/visibility`, async (c) => {
    c.header('Cache-Control', 'no-store')
    try {
      const edit = VisibilityEdit.parse(await c.req.json())
      const host = c.req.param('id')
      const { projects } = hosts.preferencesFor(host)
      const saved = await projects.changeVisibility(edit)
      hosts.emit('tree', host)
      return c.json(saved)
    } catch {
      return c.json({ code: 'bad_request', message: 'Check the path and display rules, then load them again.' }, 400)
    }
  })
  app.post(`${path}/integrations`, async (c) => {
    c.header('Cache-Control', 'no-store')
    const input = IntegrationQuery.safeParse(await c.req.json().catch(() => null))
    if (!input.success)
      return c.json({ code: 'bad_request', message: 'Check the project integration request.' } satisfies ApiError, 400)
    try {
      const { projects } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await projects.integrations(input.data))
    } catch {
      return c.json(
        { code: 'bad_request', message: 'Could not read the project integration details.' } satisfies ApiError,
        400,
      )
    }
  })
  app.patch(`${path}/integrations`, async (c) => {
    c.header('Cache-Control', 'no-store')
    const input = BindingEdit.safeParse(await c.req.json().catch(() => null))
    if (!input.success)
      return c.json({ code: 'bad_request', message: 'Check the project integration request.' } satisfies ApiError, 400)
    try {
      const { projects } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await projects.changeBinding(input.data))
    } catch {
      return c.json(
        {
          code: 'bad_request',
          message: 'Could not check the connection details. Load them again on the device.',
        } satisfies ApiError,
        400,
      )
    }
  })
  app.post(`${path}/fork-sync`, async (c) => {
    c.header('Cache-Control', 'no-store')
    const input = SyncProjectFork.safeParse(await c.req.json().catch(() => null))
    if (!input.success)
      return c.json({ code: 'bad_request', message: 'Check the project integration request.' } satisfies ApiError, 400)
    try {
      const { projects } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await projects.syncFork(input.data))
    } catch {
      return c.json(
        {
          code: 'bad_request',
          message: 'Could not confirm the sync result. Check the remote branch.',
        } satisfies ApiError,
        400,
      )
    }
  })
  mountHooks(app, hosts, path)
  app.get(`${path}/git-defaults`, async (c) => {
    c.header('Cache-Control', 'no-store')
    const q = GitDefaultsQuery.safeParse(c.req.query())
    if (!q.success) return c.json({ code: 'bad_request', message: 'Check the Git action.' } satisfies ApiError, 400)
    try {
      const { projects } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await projects.gitDefaults(q.data))
    } catch (e) {
      const { status, body } = settingsError(e)
      return c.json(body, status)
    }
  })
  app.get(`${path}/action`, async (c) => {
    c.header('Cache-Control', 'no-store')
    const q = ProjectActionQuery.safeParse(c.req.query())
    if (!q.success)
      return c.json({ code: 'bad_request', message: 'Check the project and the action.' } satisfies ApiError, 400)
    try {
      const { projects } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await projects.action(q.data))
    } catch (e) {
      const { status, body } = settingsError(e)
      return c.json(body, status)
    }
  })
  app.post(`${path}/action/models`, async (c) => {
    c.header('Cache-Control', 'no-store')
    const q = ActionCatalogQuery.safeParse(await c.req.json().catch(() => null))
    if (!q.success)
      return c.json({ code: 'bad_request', message: 'Check the project and the agent.' } satisfies ApiError, 400)
    try {
      const { projects } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await projects.actionCatalog(q.data))
    } catch (e) {
      const { status, body } = settingsError(e)
      return c.json(body, status)
    }
  })
  app.patch(`${path}/action`, async (c) => {
    c.header('Cache-Control', 'no-store')
    const edit = ProjectActionEdit.safeParse(await c.req.json().catch(() => null))
    if (!edit.success)
      return c.json(
        { code: 'bad_request', message: 'Check the action settings and the save confirmation.' } satisfies ApiError,
        400,
      )
    try {
      const { projects } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await projects.changeAction(edit.data))
    } catch (e) {
      const { status, body } = settingsError(e)
      return c.json(body, status)
    }
  })
  app.get(path, async (c) => {
    try {
      const { projects } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await projects.list())
    } catch (e) {
      const { status, body } = settingsError(e)
      return c.json(body, status)
    }
  })
  app.patch(path, async (c) => {
    const parsed = ProjectChange.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success)
      return c.json({ code: 'bad_request', message: 'Change project settings one at a time.' } satisfies ApiError, 400)
    try {
      const { projects } = hosts.preferencesFor(c.req.param('id'))
      const saved = await projects.change(parsed.data)
      if (
        parsed.data.updates.repoIcon !== undefined ||
        parsed.data.updates.displayName !== undefined ||
        parsed.data.updates.badgeColor !== undefined ||
        parsed.data.updates.externalWorktreeVisibility !== undefined ||
        parsed.data.updates.agentWorktreeVisibility !== undefined
      )
        hosts.emit('tree', c.req.param('id'))
      return c.json(saved)
    } catch (e) {
      const { status, body } = settingsError(e)
      return c.json(body, status)
    }
  })
}

function mountHooks(app: Hono, hosts: HostsService, path: '/api/v1/hosts/:id/project-preferences') {
  // Keep the script text apart from the project list and request it only when the user opens the editor.
  app.post(`${path}/setup-preview`, async (c) => {
    c.header('Cache-Control', 'no-store')
    const q = SetupQuery.safeParse(await c.req.json().catch(() => null))
    if (!q.success)
      return c.json({ code: 'bad_request', message: 'Choose a project and a base branch.' } satisfies ApiError, 400)
    try {
      const { projects } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await projects.setupPreview(q.data))
    } catch {
      return c.json({ code: 'bad_request', message: 'Could not check the setup commands.' } satisfies ApiError, 400)
    }
  })
  app.post(`${path}/hooks`, async (c) => {
    c.header('Cache-Control', 'no-store')
    const q = ReadHooks.safeParse(await c.req.json().catch(() => null))
    if (!q.success) return c.json({ code: 'bad_request', message: 'Choose a project.' } satisfies ApiError, 400)
    try {
      const { projects } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await projects.hooks(q.data.id))
    } catch {
      return c.json({ code: 'bad_request', message: 'Could not read the project hooks.' } satisfies ApiError, 400)
    }
  })
  app.patch(`${path}/hooks`, async (c) => {
    c.header('Cache-Control', 'no-store')
    const q = EditHooks.safeParse(await c.req.json().catch(() => null))
    if (!q.success)
      return c.json(
        { code: 'bad_request', message: 'Check the hook settings and the save confirmation.' } satisfies ApiError,
        400,
      )
    try {
      const { projects } = hosts.preferencesFor(c.req.param('id'))
      return c.json(await projects.changeHooks(q.data))
    } catch {
      return c.json(
        { code: 'bad_request', message: 'Could not confirm that it was saved. Load it again.' } satisfies ApiError,
        400,
      )
    }
  })
}
