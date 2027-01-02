import type { ApiError } from '@pitter/protocol'
import type { MiddlewareHandler } from 'hono'
import { matchedRoutes } from 'hono/route'
import listed from './phone-surface.json' with { type: 'json' }

/**
 * What a paired phone can reach. phone-surface.json lists every route of the phone listener.
 * - open: reached without the admin lock. The route itself or phone-actions.ts may still refuse a request.
 * - admin: only after the admin lock is opened.
 * - check: runs before other routes and does not answer a request by itself.
 */
export const phoneRoutes: Record<string, string> = listed

/** The name of a route in phone-surface.json. Checks on every path have none. The user picks the adapter ID. */
export const routeName = ({ method, path }: { method: string; path: string }) =>
  method === 'ALL' && (path === '*' || path === '/*')
    ? undefined
    : `${method} ${path.replace(/^(\/api\/external-assistants)\/[^/]+/, '$1/:adapter')}`

/** Refuses a request whose route is missing from phone-surface.json. An unknown path still gets the usual answer. */
export const listedOnly: MiddlewareHandler = async (c, next) => {
  const missing = matchedRoutes(c).some((route) => {
    const name = routeName(route)
    return name !== undefined && !Object.hasOwn(phoneRoutes, name)
  })
  if (missing)
    return c.json({ code: 'forbidden', message: 'Use this in Pitter on the server computer.' } satisfies ApiError, 403)
  await next()
}
