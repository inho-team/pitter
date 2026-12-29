import type { Hono } from 'hono'
import * as z from 'zod'
import type { HostsService } from '../hosts/hosts-service.js'
import { canonicalProject, identity } from '../projects/local-projects.js'

// Mounted only under localCli's /git/* bearer guard. A local process may be a bot.
export function mountProjectCli(app: Hono, hosts: HostsService, approve?: (path: string) => Promise<boolean>) {
  const projects = () => hosts.localProjects(hosts.summaries().find((h) => h.isLocal)?.id ?? '')
  app.get('/git/projects', async (c) => {
    const catalog = await projects()?.list()
    return c.json({ projects: catalog?.repos.map(({ id, name, path }) => ({ id, name, path })) ?? [] })
  })
  app.post('/git/projects', async (c) => {
    const { path } = z.strictObject({ path: z.string().min(1).max(4096) }).parse(await c.req.json())
    const local = projects()
    try {
      const root = await canonicalProject(path)
      const expected = await identity(root)
      if (!local || !(await approve?.(root)) || c.req.raw.signal.aborted || (await canonicalProject(root)) !== root)
        return c.json({ code: 'forbidden', message: 'Confirm the folder in Pitter on this computer.' }, 403)
      return c.json(await local.register(root, expected))
    } catch {
      return c.json({ code: 'bad_request', message: 'Choose an existing project folder.' }, 400)
    }
  })
}
