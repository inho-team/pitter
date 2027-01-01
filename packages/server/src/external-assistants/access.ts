import { join } from 'node:path'
import {
  AssistantAccessPatch,
  AssistantConnectionInput,
  type ApiError,
  type AssistantAccess,
  type AssistantApprovalCode,
  type AssistantConnectionAdded,
  type TreeRepo,
} from '@pitter/protocol'
import type { Context, Hono } from 'hono'
import {
  createFunnel,
  createTailscale,
  FUNNEL_HTTPS_PORT,
  OLD_FUNNEL_HTTPS_PORT,
  type TailscaleExec,
} from '../remote/tailscale.js'
import { toApiError } from '../shared/http.js'
import type { Store } from '../storage/store.js'
import type { CliTasks } from '../tasks/cli-tasks.js'
import type { TicketsService } from '../teams/tickets.js'
import { ConnectedAssistants } from './connected.js'
import { AssistantConnections } from './connections.js'
import { doorApp } from './door-routes.js'
import { AssistantDoor } from './door.js'

type Options = { dataDir: string; assistantPort?: number; assistantRetryMs?: number }
type Services = {
  store: Store
  tasks: CliTasks
  tickets: TicketsService
  hosts: { tree(id: string): Promise<TreeRepo[]> }
  exec: TailscaleExec | null
  log(line: string): void
}

const json = (c: Context) => c.req.json<unknown>().catch(() => null)
const refuse = (c: Context, status: 400 | 404, message: string) =>
  c.json({ code: status === 404 ? 'not_found' : 'bad_request', message } satisfies ApiError, status)

/** Assistants that a person connects in Settings: the door they come in through and the API of the screen. */
export function assistantAccess(opts: Options, { store, tasks, tickets, hosts, exec, log }: Services) {
  const connections = new AssistantConnections(join(opts.dataDir, 'assistant-connections.db'))
  const connected = new ConnectedAssistants(connections, tasks, tickets)
  const app = doorApp({ connected, address: () => door.address ?? '', log })
  const door: AssistantDoor = new AssistantDoor({
    store,
    tailscale: createTailscale(exec, FUNNEL_HTTPS_PORT),
    funnel: createFunnel(exec),
    oldFunnel: createFunnel(exec, OLD_FUNNEL_HTTPS_PORT),
    port: opts.assistantPort ?? 47804,
    retryMs: opts.assistantRetryMs ?? 30_000,
    app,
    needed: () => connections.list().length > 0,
    log,
  })
  const status = (): AssistantAccess => ({
    enabled: door.enabled,
    ...(door.address ? { address: door.address } : {}),
    ...(door.problem ? { problem: door.problem } : {}),
    connections: connections.list(),
  })

  /** Shared by the window on this computer and by phones, where it sits behind the admin lock. */
  function mount(api: Hono) {
    const path = '/api/v1/assistant-connections'
    api.get(path, (c) => c.json(status()))
    api.patch(path, async (c) => {
      const body = AssistantAccessPatch.safeParse(await json(c))
      if (!body.success) return refuse(c, 400, 'The setting value is not valid.')
      await door.setEnabled(body.data.enabled)
      return c.json(status())
    })
    api.post(path, async (c) => {
      const body = AssistantConnectionInput.safeParse(await json(c))
      if (!body.success) return refuse(c, 400, 'Choose an assistant and a project.')
      const { hostId, worktreeId } = body.data
      try {
        const repos = await hosts.tree(hostId)
        if (!repos.some((r) => r.worktrees.some((w) => w.id === worktreeId)))
          return refuse(c, 404, 'This project is no longer on this computer. Choose another project.')
      } catch (e) {
        const failed = toApiError(e)
        return c.json(failed.body, failed.status)
      }
      const added = connections.add(body.data)
      await door.sync()
      c.header('Cache-Control', 'no-store')
      return c.json(added satisfies AssistantConnectionAdded)
    })
    api.post(`${path}/:id/code`, (c) => {
      const connection = connections.get(c.req.param('id'))
      const code = connection && connected.oauth.createApproval(connection)
      if (!code) return refuse(c, 404, 'This assistant is already disconnected.')
      c.header('Cache-Control', 'no-store')
      return c.json(code satisfies AssistantApprovalCode)
    })
    api.delete(`${path}/:id`, async (c) => {
      if (!connected.disconnect(c.req.param('id'))) return refuse(c, 404, 'This assistant is already disconnected.')
      await door.sync()
      return c.json({ ok: true })
    })
  }

  return {
    mount,
    get port() {
      return door.listeningPort
    },
    start: () => door.sync(),
    close: async () => {
      await door.close()
      await connected.close()
    },
  }
}
