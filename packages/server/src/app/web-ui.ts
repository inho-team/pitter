import { serveStatic } from '@hono/node-server/serve-static'
import type { ApiError } from '@pitter/protocol'
import type { Hono } from 'hono'

// The visual and 3D srcdoc frames inherit this policy. Their scripts need different
// permissions from the inline theme boot, so leave script-src and default-src unset.
const documentPolicy = "frame-ancestors 'none'; object-src 'none'; base-uri 'none'"

export function mountWebUi(app: Hono, root: string) {
  app.use('/api/*', async (c) => c.json({ code: 'not_found', message: 'Unknown path.' } satisfies ApiError, 404))
  app.use('/*', async (c, next) => {
    await next()
    if (c.res.headers.get('content-type')?.startsWith('text/html')) {
      c.header('Content-Security-Policy', documentPolicy)
    }
  })
  app.use('/*', serveStatic({ root }))
  app.get('*', serveStatic({ root, path: 'index.html' }))
}
