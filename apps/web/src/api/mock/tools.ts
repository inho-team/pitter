import { mockMcp } from '../mock-mcp.js'
import type { ToolData, ToolChange } from '@pitter/protocol'
import { type PitterClient } from '../client.js'
import { sshEdit, scheduleEdit, pluginEdit } from './edits.js'
import { type MockContext } from './context.js'

export function toolChange(ctx: MockContext): PitterClient['settings']['changeTool'] {
  return async (id, e) => {
    const all = ctx.catalog(id)
    if (e.kind === 'mcpManage') {
      if (all.mcp.page !== 'mcp') throw new Error('page')
      return structuredClone(mockMcp(all.mcp, e.action))
    }

    if (sshEdit(e)) return ssh(ctx, id, all, e)
    if (scheduleEdit(e)) return schedule(ctx, id, all, e)
    if (pluginEdit(e)) return plugin(ctx, id, all, e)
    if (e.kind === 'taskSelection') {
      const scope = all[e.page]
      if ((scope.page !== 'taskTeams' && scope.page !== 'taskRepos') || scope.revision !== e.revision)
        throw new Error('stale')
      scope.all = e.selection === null
      scope.selected = e.selection ?? scope.items.map((i) => i.id)
      scope.revision = crypto.randomUUID().replaceAll('-', '').repeat(2)
      return structuredClone(scope)
    }
    const changeOther = (): ToolData => {
      const a =
        all[
          (
            {
              create: 'profiles',
              remove: 'profiles',

              organization: 'account',
              selectService: 'integrations',
              stopLink: 'links',
              agent: 'mcp',
              pauseProvider: 'providers',
              moveProvider: 'providers',
              workspace: 'mcp',
              shared: 'mcp',
            } as const
          )[e.kind]
        ]
      if (a.page === 'providers' && (e.kind === 'moveProvider' || e.kind === 'pauseProvider')) {
        const index = a.items.findIndex((i) => i.id === e.id)
        const item = a.items[index]!
        if (e.kind === 'pauseProvider') item.paused = e.paused
        else {
          a.items.splice(index, 1)
          a.items.splice(index + (e.direction === 'up' ? -1 : 1), 0, item)
        }
        a.items.forEach((i, n) => {
          i.up = n > 0
          i.down = n + 1 < a.items.length
        })
      }
      const changeService = (): ToolData => {
        if (a.page === 'profiles') {
          if (e.kind === 'create')
            a.items.push({ name: e.label, id: crypto.randomUUID(), scope: 'isolated', managed: false })
          if (e.kind === 'remove') a.items = a.items.filter((p) => p.id !== e.id)
        }

        if (a.page === 'links' && e.kind === 'stopLink') a.items = a.items.filter((i) => i.id !== e.id)
        if (a.page === 'integrations' && e.kind === 'selectService') a.items[0]!.selected = e.id
        if (a.page === 'account' && e.kind === 'organization') a.current = e.id
        if (a.page === 'mcp') {
          const s = a.items.find((i) => 'id' in e && i.id === e.id)!
          if (e.kind === 'workspace' && s.scope) {
            if (e.target === null) s.scope.later = e.enabled
            else for (const p of s.scope.projects) if (p.id === e.target) p.enabled = e.enabled
          }
          if (e.kind === 'shared') s.sharedProcess = e.enabled
          if (e.kind === 'agent')
            s.agentsOff = e.enabled ? s.agentsOff.filter((v) => v !== e.agent) : [...s.agentsOff, e.agent]
        }
        return structuredClone(a)
      }
      return changeService()
    }
    return changeOther()
  }
}

type Edit<F> = F extends ((e: ToolChange) => e is infer T extends ToolChange) ? T : never
function ssh(ctx: MockContext, id: string, all: ReturnType<MockContext['catalog']>, e: Edit<typeof sshEdit>): ToolData {
  const page = all.ssh
  if (page.page !== 'ssh') throw new Error('page')
  if (!ctx.sshDetails.has(id))
    ctx.sshDetails.set(
      id,
      new Map([
        [
          'host',
          {
            id: 'host',
            generation: 1,
            revision: '1'.repeat(64),
            imported: true,
            hasProxy: true,
            target: {
              label: 'Development',
              host: 'dev.example.test',
              username: 'dev',
              port: 22,
              identityFile: '~/.ssh/id_ed25519',
              allowRemoteCliControl: true,
            },
          },
        ],
      ]),
    )
  const details = ctx.sshDetails.get(id)!
  const key = e.kind === 'sshAdd' ? crypto.randomUUID() : e.id
  const item = page.items.find((i) => i.id === key)
  const detail = details.get(key)
  if (e.kind === 'sshState')
    return structuredClone({
      ...page,
      diagnostics: {
        id: key,
        status: item?.connected ? ('connected' as const) : ('disconnected' as const),
        platform: 'linux' as const,
        attempt: 0,
        folderDownload: true,
      },
    })
  if (e.kind === 'sshInspect' && detail) return structuredClone({ ...page, detail })
  const updateTarget = (): ToolData => {
    if (e.kind === 'connect' && item) item.connected = true
    if ((e.kind === 'sshRemove' || e.kind === 'sshUpdate') && detail?.revision !== e.revision) throw new Error('stale')
    if (e.kind === 'sshRemove') {
      page.items = page.items.filter((i) => i.id !== key)
      details.delete(key)
    }
    if (e.kind === 'sshAdd' || e.kind === 'sshUpdate') {
      const { proxyCommand, ...target } = e.target
      details.set(key, {
        id: key,
        target,
        revision: crypto.randomUUID().replaceAll('-', '').repeat(2),
        imported: false,
        generation: 1,
        hasProxy: !!proxyCommand || (e.kind === 'sshUpdate' && !e.clearProxy && !!detail?.hasProxy),
      })
      if (item) item.name = target.label
      else page.items.push({ id: key, name: target.label, generation: 1, connected: false })
    }
    return structuredClone(page)
  }
  return updateTarget()
}
function schedule(
  ctx: MockContext,
  id: string,
  all: ReturnType<MockContext['catalog']>,
  e: Edit<typeof scheduleEdit>,
): ToolData {
  const page = all.automations
  if (page.page !== 'automations') throw new Error('page')
  if (e.kind === 'scheduleNew')
    return structuredClone({
      ...page,
      options: {
        truncated: false,
        projects: [{ id: 'demo', name: 'Demo', folder: false, workspaces: [{ id: 'main', name: 'main' }] }],
        agents: [
          { id: 'codex', name: 'Codex' },
          { id: 'claude', name: 'Claude' },
        ],
      },
    })
  if (e.kind === 'scheduleCreate') {
    const { name, timezone, agentId, enabled, rrule, missedRunGraceMinutes } = e.draft
    page.items.push({
      name,
      timezone,
      agentId,
      enabled,
      id: e.creationKey,
      updatedAt: Date.now(),
      nextRunAt: null,
      locked: false,
      timing: { name, timezone, rrule, missedRunGraceMinutes },
    })
  } else {
    const item = page.items.find((i) => i.id === e.id)
    if (!item || item.updatedAt !== e.updatedAt) throw new Error('stale')
    if (e.kind === 'scheduleRuns')
      return structuredClone({
        ...page,
        history: {
          id: e.id,
          runs: [
            {
              id: 'run1',
              automationId: e.id,
              scheduledFor: Date.now() - 3600000,
              status: 'completed' as const,
              trigger: 'scheduled' as const,
              workspaceDisplayName: 'Review',
            },
          ],
        },
      })
    if (e.kind === 'schedule') item.enabled = e.enabled
    if (e.kind === 'scheduleUpdate')
      Object.assign(item, { timing: e.timing, name: e.timing.name, timezone: e.timing.timezone })
    if (e.kind === 'scheduleDelete') page.items = page.items.filter((i) => i.id !== e.id)
    item.updatedAt++
  }
  return structuredClone(page)
}
function plugin(
  ctx: MockContext,
  id: string,
  all: ReturnType<MockContext['catalog']>,
  e: Edit<typeof pluginEdit>,
): ToolData {
  const p = all.plugins
  if (p.page !== 'plugins') throw new Error('page')
  const pending = ctx.reviews.get(id)
  ctx.reviews.delete(id)
  if (e.kind === 'pluginDev') {
    const develop = (): ToolData => {
      const name = 'demo.development'
      const item = p.items.find((i) => i.id === name)
      if (e.action === 'unload') {
        if (ctx.devPaths.get(id) !== e.path) throw new Error('folder')
        ctx.devPaths.delete(id)
        p.items = p.items.filter((i) => i !== item)
      } else {
        ctx.devPaths.set(id, e.path)
        if (item) item.changes = (item.changes ?? 0) + 1
        else
          p.items.push({
            id: name,
            name,
            publisher: 'Demo',
            version: '1',
            status: 'disabled',
            locked: true,
            reviewable: false,
            rights: ['workspace.read'],
            removable: false,
            updatable: false,
            restartable: false,
            development: true,
            unloadable: true,
            changes: 0,
          })
        const token = crypto.randomUUID()
        ctx.reviews.set(id, { token, name, catalog: false, dev: true })
        return structuredClone({
          ...p,
          review: {
            token,
            title: name,
            why: 'trusted-worker',
            details: [e.path, 'workspace.read'],
            stale: false,
            development: true,
          },
        })
      }
      return structuredClone(p)
    }
    return develop()
  }
  if (e.kind === 'pluginSystem') p.enabled = e.enabled
  if (e.kind === 'pluginInstall' || e.kind === 'pluginCatalogAdd') {
    const reviewInstall = (): ToolData => {
      if (e.kind === 'pluginCatalogAdd') {
        const existing = p.catalogs.find((c) => c.url === e.input && c.ref === (e.ref ?? 'main'))
        if (existing) {
          existing.stale = false
          existing.fetchedAt = Date.now()
          return structuredClone(p)
        }
      }
      const catalog = e.kind === 'pluginCatalogAdd'
      const name =
        e.kind === 'pluginCatalogAdd'
          ? e.input
          : e.source.kind === 'catalog'
            ? e.source.pluginKey
            : e.source.kind === 'git'
              ? e.source.input
              : e.source.path
      const token = crypto.randomUUID()
      const ref = e.kind === 'pluginCatalogAdd' ? e.ref : undefined
      ctx.reviews.set(id, { token, name, catalog, ref })
      return structuredClone({
        ...p,
        review: {
          token,
          title: name,
          why: catalog ? 'Catalog' : 'trusted-worker',
          details: catalog ? ['Git · ' + (ref ?? 'main')] : ['workspace.read', 'commands · Preview'],
          stale: false,
        },
      })
    }
    return reviewInstall()
  }
  if (e.kind === 'pluginApprove') {
    if (!pending || pending.token !== e.token) throw new Error('token')
    const name = pending.name
    if (pending.dev) {
      const item = p.items.find((i) => i.id === name)!
      item.locked = false
      item.status = 'running'
      return structuredClone(p)
    }
    if (pending.catalog)
      p.catalogs.push({
        id: name,
        name,
        url: name,
        ref: pending.ref ?? 'main',
        official: false,
        stale: false,
      })
    else
      p.items.push({
        id: name,
        name,
        publisher: 'Demo',
        version: '1.0',
        status: 'running',
        locked: false,
        reviewable: false,
        rights: ['workspace.read'],
        removable: true,
        updatable: true,
        restartable: true,
      })
  }
  const managePlugin = (): ToolData => {
    if (e.kind === 'pluginCatalogRemove') p.catalogs = p.catalogs.filter((c) => c.id !== e.id)
    if (e.kind === 'plugin' || e.kind === 'pluginAction') {
      const item = p.items.find((i) => i.id === e.id)!
      if (e.kind === 'plugin') item.status = e.enabled ? 'running' : 'disabled'
      else if (e.action === 'unload' && item.unloadable) {
        ctx.devPaths.delete(id)
        p.items = p.items.filter((i) => i !== item)
      } else if (e.action === 'remove') p.items = p.items.filter((i) => i !== item)
      else if (e.action === 'update') {
        item.version = '2.0'
        return structuredClone({ ...p, result: 'updated' as const })
      } else if (e.action === 'logs')
        return structuredClone({ ...p, logs: { name: item.name, lines: ['info · Running'] } })
    }
    return structuredClone(p)
  }
  return managePlugin()
}
