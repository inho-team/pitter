import { DebugRequest, type DebugReply } from '@pitter/protocol'
import type { Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { canonicalProject, identity } from '../projects/local-projects.js'
import { sameToken } from '../shared/http.js'
import { DebugRuns } from '../terminals/debug-runs.js'
import { startNode } from '../terminals/debug-node.js'
import { startPython } from '../terminals/debug-python.js'
import { debugSource, type Review } from './debug-source.js'
import type { ServerServices } from './server-services.js'
import type { ServerWorkflows } from './server-workflows.js'
import type { ServerTools } from './server-tools.js'

type Deps = Pick<ServerServices, 'hosts'> & Pick<ServerWorkflows, 'approvals'> & Pick<ServerTools, 'browser'>
class Declined extends Error {}

async function folder(hosts: Deps['hosts'], project: string) {
  const host = hosts.summaries().find((h) => h.isLocal && h.state === 'connected')
  if (!host) throw Error()
  const local = hosts.localProjects(host.id)
  if (local) return local.root(project)
  const { repos, worktrees } = await hosts.worktrees(host.id)
  const tree = worktrees.find((w) => w.id === project)
  if (!tree || !repos.some((r) => r.id === tree.repoId && !r.hidden)) throw Error()
  return canonicalProject(tree.path)
}

async function execute(
  input: DebugRequest,
  runs: DebugRuns,
  { hosts, browser }: Deps,
  review: Review,
  cli: boolean,
): Promise<DebugReply> {
  if (input.op === 'network') {
    if (cli) {
      const tab = browser.snapshot().pages.find((p) => p.id === input.page)
      if (!tab) throw Error()
      const origin = new URL(tab.url).origin
      await review({
        operation: 'debug.network',
        summary:
          input.action === 'start'
            ? 'Record requests in this tab'
            : input.action === 'stop'
              ? 'Stop recording and share requests'
              : 'Share recorded requests',
        target: origin,
        impact: 'The local command can see sites, methods, response codes and timings.',
      })
      if (browser.snapshot().pages.find((p) => p.id === input.page)?.url !== tab.url) throw Error()
    }
    return browser.debugNetwork(input.page, input.action)
  }
  const { project } = input
  const root = await folder(hosts, project)
  if (input.op === 'list') return { profiles: await runs.profiles(root), runs: runs.list(project) }
  if (input.op === 'read') return runs.read(project, input.id, input.after)
  if (input.op === 'control') {
    await runs.control(project, input.id, input.generation, input.action)
    return { run: runs.read(project, input.id, 0).run }
  }
  const original = await identity(root)
  const checked = async () => {
    if ((await folder(hosts, project)) !== root || (await identity(root)) !== original) throw Error()
    return root
  }
  if (input.op === 'start') {
    const profile = (await runs.profiles(root)).find((p) => p.id === input.profile && p.digest === input.digest)
    if (!profile) throw Error()
    if (input.parent && runs.read(project, input.parent, 0).run.profile.id !== profile.id) throw Error()
    const command =
      profile.command ?? [profile.kind, profile.program, ...profile.args].map((x) => JSON.stringify(x)).join(' ')
    await review({
      operation: 'debug.start',
      summary: 'Run this project and share debugging details with local tools',
      target: root,
      impact: command,
    })
    return { run: await runs.start(await checked(), project, profile, input.breakpoint, input.parent) }
  }
  const { run } = runs.read(project, input.id, 0)
  const result = await debugSource(input, checked, review, cli)
  return { ...result, run }
}

export function mountDebug(app: Hono, deps: Deps, token: string) {
  const runs = new DebugRuns({ node: startNode, python: startPython })
  const closed = new AbortController()
  const handler = (cli: boolean) => async (c: Context) => {
    c.header('Cache-Control', 'no-store')
    if (cli && !sameToken(c.req.header('authorization') ?? '', 'Bearer ' + token))
      return c.json({ code: 'unauthorized', message: 'Local CLI access required.' }, 401)
    const parsed = DebugRequest.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ code: 'bad_request', message: 'Check the run options and try again.' }, 400)
    const signal = AbortSignal.any([closed.signal, c.req.raw.signal])
    const review: Review = async (plan) => {
      const decision = await deps.approvals.wait({ ...plan, localOnly: true, signal })
      if (decision !== 'approved' || signal.aborted) throw new Declined()
    }
    try {
      return c.json(await execute(parsed.data, runs, deps, review, cli))
    } catch (error) {
      if (error instanceof Declined)
        return c.json({ code: 'forbidden', message: 'The request was not approved. Try again in Pitter.' }, 403)
      return c.json({ code: 'conflict', message: 'Refresh the project and check the selected file or run.' }, 409)
    }
  }
  const limit = bodyLimit({ maxSize: 128 * 1024 })
  app.post('/api/v1/debug', limit, handler(false))
  app.post('/cli/v1/debug', limit, handler(true))
  return () => {
    closed.abort()
    runs.close()
  }
}
