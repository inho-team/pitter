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
      // Without this a browser may keep showing the page of the previous version, whose other files are gone.
      c.header('Cache-Control', 'no-cache')
    }
  })
  app.use('/*', serveStatic({ root }))
  // A missing build file must fail. The page in its place would be read as a script.
  app.get('/assets/*', (c) => c.notFound())
  app.get('*', serveStatic({ root, path: 'index.html' }))
}
