import * as z from 'zod'
import { CliHere } from './cli.js'

const id = z.union([z.string().max(128), z.int().nonnegative()])
const op = z.strictObject({
  id: id.optional(),
  cmd: z.string().min(1).max(100),
  args: z.record(z.string(), z.unknown()).optional(),
})
export const BatchPlan = z.strictObject({ ops: z.array(op).min(1).max(32) })
export const BatchRequest = BatchPlan.extend({ me: z.string().min(1).optional(), here: CliHere.optional() })
export type BatchOp = z.infer<typeof op>
const result = z.discriminatedUnion('ok', [
  z.strictObject({ id, ok: z.literal(true), data: z.unknown() }),
  z.strictObject({ id, ok: z.literal(false), error: z.strictObject({ code: z.string(), message: z.string() }) }),
])
export const BatchResponse = z.strictObject({
  ok: z.literal(true),
  results: z.array(result).max(32),
  cut: z.literal(true).optional(),
})
export type BatchResult = z.infer<typeof result>
export function batchError(id: BatchResult['id'], code: string, message: string): BatchResult {
  return { id, ok: false, error: { code, message } }
}

/** Keep the entire envelope, newline and cut marker within the byte limit. */
export function boundedBatch(results: BatchResult[], cut = false): z.infer<typeof BatchResponse> {
  const encoder = new TextEncoder()
  const kept: BatchResult[] = []
  let size = encoder.encode(JSON.stringify({ ok: true, results: [], cut: true }) + '\n').length
  for (const item of results) {
    const bytes = encoder.encode(JSON.stringify(item)).length + 1
    if (size + bytes > 256 * 1024) {
      cut = true
      continue
    }
    size += bytes
    kept.push(item)
  }
  return { ok: true, results: kept, ...(cut ? { cut: true as const } : {}) }
}
