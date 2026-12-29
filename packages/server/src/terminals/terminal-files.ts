import { randomUUID } from 'node:crypto'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { allowedName, target } from '../projects/local-files-path.js'
import { ATTACH_MAX_BYTES, type ApiError, type TerminalFile, type TerminalRunning } from '@pitter/protocol'
import { z } from 'zod'
import type { Hono, Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { safeName } from '../shared/safe-name.js'
import { bareTerminalId, isDaemonTerminal } from '../shared/terminal-id.js'
import type { HostsService } from '../hosts/hosts-service.js'
import { toApiError } from '../shared/http.js'

const IMAGE = /\.(png|jpe?g|gif|webp|bmp|heic|heif|tiff?)$/i

/** Uploads files dropped or pasted into a terminal to that device and returns the paths. The screen types those paths. */
export function mountTerminalFileRoutes(
  app: Hono,
  hosts: Pick<HostsService, 'localProjects' | 'localTerminals'> &
    Partial<Pick<HostsService, 'terminalImages' | 'terminalTitles'>>,
  device?: (c: Context) => string,
): void {
  app.get('/api/v1/hosts/:id/terminal-image', async (c) => {
    c.header('cache-control', 'no-store')
    const params = z
      .strictObject({ key: z.string().regex(/^[a-f0-9]{64}$/), index: z.string().regex(/^(0|[1-9]\d{0,2})$/) })
      .safeParse(c.req.query())
    if (!params.success) return c.json({ ok: false }, 400)
    const { key, index } = params.data
    const result = await hosts.terminalImages
      ?.read(c.req.param('id'), device ? device(c) : null, key, Number(index))
      .catch(() => null)
    return c.json(result ?? { ok: false })
  })
  app.post('/api/v1/hosts/:id/terminal-title', bodyLimit({ maxSize: 8192 }), async (c) => {
    const params = z
      .strictObject({
        terminalId: z.string().min(1).max(512),
        title: z
          .string()
          .max(1024)
          .regex(/^[^\p{Cc}\u2028\u2029]*$/u),
      })
      .safeParse(await c.req.json().catch(() => null))
    if (!params.success || !hosts.terminalTitles)
      return c.json({ code: 'bad_request', message: 'Enter a title on one line.' } satisfies ApiError, 400)
    try {
      const { terminalId, title } = params.data
      await hosts.terminalTitles.edit(c.req.param('id'), terminalId, 'title', title)
      return c.json({ ok: true })
    } catch (e) {
      const { status, body } = toApiError(e)
      return c.json(body, status)
    }
  })
  // A live shell without an agent can still have a running program.
  app.get('/api/v1/hosts/:id/terminal-running', async (c) => {
    const terminalId = c.req.query('id')
    if (!terminalId)
      return c.json({ code: 'bad_request', message: 'A terminal id is required.' } satisfies ApiError, 400)
    const id = c.req.param('id')
    const sessions = isDaemonTerminal(terminalId) ? await hosts.localTerminals?.(id) : undefined
    const session = sessions?.find((s) => s.id === bareTerminalId(terminalId))
    const state = !session
      ? 'unknown'
      : !session.alive
        ? 'idle'
        : session.agent || session.resume
          ? 'running'
          : 'unknown'
    return c.json({ state } satisfies TerminalRunning)
  })
  app.post(
    '/api/v1/hosts/:id/terminal-files',
    bodyLimit({
      maxSize: ATTACH_MAX_BYTES,
      onError: (c) =>
        c.json({ code: 'bad_request', message: 'A single file can be up to 50 MB.' } satisfies ApiError, 413),
    }),
    async (c) => {
      const [id, raw, worktree] = [c.req.param('id'), c.req.query('name'), c.req.query('worktree')]
      if (!raw) return c.json({ code: 'bad_request', message: 'A file name is required.' } satisfies ApiError, 400)
      const name = safeName(raw)
      const projects = hosts.localProjects(id)
      const image = IMAGE.test(name)
      if (!allowedName(name))
        return c.json(
          { code: 'bad_request', message: 'Choose a regular file inside the project folder.' } satisfies ApiError,
          400,
        )
      if (!projects || (!image && !worktree))
        return c.json(
          {
            code: 'bad_request',
            message: 'Choose the project folder again.',
          } satisfies ApiError,
          400,
        )
      const bytes = Buffer.from(await c.req.arrayBuffer())
      try {
        const root = worktree && (await projects.root(worktree))
        const path = image
          ? join(await mkdtemp(join(tmpdir(), 'pitter-paste-')), name)
          : target(root!, '.pitter/drops/' + randomUUID() + '/' + name, true).file
        await writeFile(path, bytes, { flag: 'wx', mode: 0o600 })
        return c.json({ path } satisfies TerminalFile)
      } catch (e) {
        const { status, body } = toApiError(e)
        return c.json(body, status)
      }
    },
  )
}
