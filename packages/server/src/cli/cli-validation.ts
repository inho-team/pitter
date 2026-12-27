import type { ApiError } from '@pitter/protocol'
import type { Context } from 'hono'
import type * as z from 'zod'
import { en } from 'zod/locales'
export const fail = (c: Context, status: 400 | 401 | 403 | 404, code: ApiError['code'], message: string) =>
  c.json({ code, message } satisfies ApiError, status)
// The command shows the reason as is, so write it in English.
const error = en().localeError
export const body = async <T>(c: Context, schema: z.ZodType<T>) =>
  schema.safeParse(await c.req.json().catch(() => null), { error })
export const why = (e: z.ZodError) =>
  e.issues.map((i) => [i.path.join('.'), i.message].filter(Boolean).join(' ')).join('; ')
