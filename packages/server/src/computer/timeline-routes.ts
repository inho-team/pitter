import { TimelineChat, TimelineQuery, TimelineRetention } from '@pitter/protocol'
import type { Hono } from 'hono'
import type { ComputerTimeline } from './computer-timeline.js'

export function mountTimeline(app: Hono, timeline: ComputerTimeline) {
  app.get('/api/v1/computer/timeline', (c) => {
    c.header('Cache-Control', 'no-store')
    const q = TimelineQuery.safeParse(c.req.query())
    if (!q.success) return c.json({ code: 'invalid' }, 400)
    return c.json(timeline.page(q.data))
  })
}
// On paired phones these routes require the extra administrator unlock.
export function mountTimelineAdmin(app: Hono, timeline: ComputerTimeline) {
  app.delete('/api/v1/computer/timeline', (c) => {
    const q = c.req.query()
    if (q.all === '1' && Object.keys(q).length === 1) timeline.clear()
    else {
      const chat = TimelineChat.safeParse(q)
      if (!chat.success) return c.json({ code: 'invalid' }, 400)
      timeline.clear(chat.data)
    }
    return c.json({ ok: true })
  })
  app.patch('/api/v1/computer/timeline', async (c) => {
    const q = TimelineRetention.safeParse(await c.req.json().catch(() => null))
    if (!q.success) return c.json({ code: 'invalid' }, 400)
    timeline.retain(q.data.hostId, q.data.days)
    return c.json({ ok: true })
  })
  app.post('/api/v1/computer/timeline/clean', (c) => {
    timeline.clean()
    return c.json({ ok: true })
  })
}
