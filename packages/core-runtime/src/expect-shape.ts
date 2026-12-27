import type * as z from 'zod'

export function validate<T>(value: unknown, schema: z.ZodType<T>, failure: (issues: z.core.$ZodIssue[]) => Error): T {
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw failure(parsed.error.issues)
  return parsed.data
}
