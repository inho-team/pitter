import { PersonalChange } from '@pitter/protocol'
import type { Hono, Context } from 'hono'
import type { Personal } from './personal.js'

export function mountPersonal(app: Hono, personal: Personal, unlocked?: (c: Context) => boolean) {
  const path = '/api/v1/assistant/personal'
  app.use(path, async (c, next) => {
    c.header('Cache-Control', 'no-store')
    if (unlocked && !unlocked(c))
      return c.json({ code: 'locked', message: 'The remote admin lock must be opened.' }, 403)
    await next()
  })
  app.get(path, (c) => c.json(personal.read()))
  app.post(path, async (c) => {
    const input = PersonalChange.safeParse(await c.req.json().catch(() => null))
    if (!input.success) return c.json({ code: 'bad_request', message: 'Check the assistant settings.' }, 400)
    const state = personal.change(input.data)
    if (
      !state &&
      (input.data.op === 'remember' || (input.data.op === 'save' && !input.data.id)) &&
      personal.read().facts.length >= 200
    )
      return c.json(
        { code: 'limit_reached', message: 'All 200 memories are in use. Review saved memories to make room.' },
        422,
      )
    return state
      ? c.json(state)
      : c.json({ code: 'conflict', message: 'Check for duplicate or missing memories.' }, 409)
  })
}
