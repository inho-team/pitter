import type { Context, Hono } from 'hono'
import * as z from 'zod'
import { ExecutionLocked } from '../shared/http.js'
import { ChannelAction, ChannelError, WorkflowInput, memoryCommand } from '@pitter/protocol'
import type { ChannelService } from './channels.js'
import { skills } from './bot-skills.js'

export function mountChannels(
  app: Hono,
  service: ChannelService,
  unlocked?: (c: Context) => boolean,
  canExecute?: (c: Context) => boolean,
) {
  app.post('/api/v1/channels/draft', async (c) => {
    try {
      const a = z
        .object({ id: z.string(), input: WorkflowInput, request: z.string().trim().min(1).max(2000) })
        .parse(await c.req.json())
      return c.json(await service.draft(a.id, a.input, a.request))
    } catch (e) {
      return c.json(
        {
          code: 'bad_request',
          message:
            e instanceof ChannelError ? e.message : 'The change could not be prepared. Ask for one step at a time.',
        },
        400,
      )
    }
  })
  app.get('/api/v1/channels/skills', (c) => c.json(skills()))
  app.get('/api/v1/channels', (c) => {
    const s = service.snapshot()
    return c.json(c.req.query('revision') === String(s.revision) ? null : s)
  })
  app.post('/api/v1/channels', async (c) => {
    const a = ChannelAction.safeParse(await c.req.json().catch(() => null))
    if (!a.success) return c.json({ code: 'bad_request', message: 'Check the channel input.' }, 400)
    try {
      const input = a.data
      if (
        input.kind === 'post' &&
        input.roomId.startsWith('dm:') &&
        memoryCommand(input.text) &&
        unlocked &&
        !unlocked(c)
      )
        return c.json({ code: 'locked', message: 'The remote admin lock must be opened.' }, 403)
      if (input.kind === 'profile' && canExecute && !canExecute(c)) throw new ExecutionLocked()
      if (canExecute && (input.kind === 'post' || input.kind === 'choose')) {
        if ((input.kind === 'post' || input.workflowId) && !canExecute(c)) throw new ExecutionLocked()
        await service.act(input, undefined, () => canExecute(c))
      } else await service.act(input)
      return c.json(service.snapshot())
    } catch (e) {
      if (e instanceof ExecutionLocked) return c.json({ code: 'locked', message: e.message }, 403)
      if (e instanceof ChannelError) return c.json({ code: 'bad_request', message: e.message }, 400)
      throw e
    }
  })
}
