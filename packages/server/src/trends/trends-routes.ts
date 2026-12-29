import { TrendQuery, TrendsChange } from '@pitter/protocol'
import { Hono } from 'hono'
import type { TrendsService } from './trends-service.js'

// Mounted only on the authenticated local screen and CLI listeners.
export function trendRoutes(service: TrendsService) {
  const app = new Hono()
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store')
    await next()
  })
  const error = { code: 'bad_request', message: 'Check the country and trend settings, then try again.' }
  app.get('/', (c) => c.json(service.state()))
  app.get('/items', (c) => {
    const q = TrendQuery.safeParse(c.req.query())
    return q.success ? c.json(service.items(q.data)) : c.json(error, 400)
  })
  app.post('/', async (c) => {
    const change = TrendsChange.safeParse(await c.req.json().catch(() => null))
    if (!change.success) return c.json(error, 400)
    const result = await service.change(change.data)
    return result ? c.json(result) : c.json(error, 400)
  })
  return app
}
