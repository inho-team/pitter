import {
  BatchPlan,
  BatchResponse,
  batchError,
  boundedBatch,
  batchAllowed,
  type BatchOp,
  type BatchResult,
} from '@pitter/protocol'
import * as z from 'zod'
import { args, bodyText, json, text, UsageError } from './args.js'
import { call } from './client.js'
import { here } from './here.js'
import type { Io } from './io.js'
import { plan } from './plan.js'
import { skillGuide, skillNames } from './skills.js'

/** Local reads stay on the invoking machine. Never pass caller-supplied argv to the dispatcher. */
async function local(op: BatchOp, id: BatchResult['id'], io: Io): Promise<BatchResult | undefined> {
  const a = op.args ?? {}
  if (!batchAllowed(op.cmd, a)) return batchError(id, 'not_allowed', 'Only read-only lookups are allowed.')
  try {
    if (op.cmd === 'skills list') {
      z.strictObject({}).parse(a)
      return { id, ok: true, data: skillNames() }
    }
    if (op.cmd === 'skills get') {
      const { name } = z.strictObject({ name: z.string() }).parse(a)
      const data = skillGuide(name)
      return data === undefined ? batchError(id, 'not_found', 'Unknown skill.') : { id, ok: true, data }
    }
    if (op.cmd === 'plan list' || op.cmd === 'plan show' || op.cmd === 'plan check') {
      const argv = ['--json']
      if (op.cmd === 'plan list') z.strictObject({}).parse(a)
      else argv.push('--', z.strictObject({ slug: z.string() }).parse(a).slug)
      let output = ''
      await plan(op.cmd.split(' ')[1], argv, {
        ...io,
        out: (s) => {
          output += s
        },
      })
      return { id, ok: true, data: JSON.parse(output) }
    }
  } catch {
    return batchError(id, 'bad_request', 'Invalid local lookup or missing plan.')
  }
}

export async function batch(argv: string[], io: Io) {
  const { values } = args(argv, { file: text, json }, 0)
  if (!values.json) throw new UsageError('--json is required for batch.')
  const raw = await bodyText(values.file ?? '-', io, 'Provide a batch plan.')
  let input: unknown
  try {
    input = JSON.parse(raw)
  } catch {
    throw new UsageError('Expected a JSON batch plan.')
  }
  const parsed = BatchPlan.safeParse(input)
  if (!parsed.success) throw new UsageError('Expected 1 to 32 operations with cmd, optional id and args.')
  const ops: BatchOp[] = [],
    results: BatchResult[] = []
  for (const [index, op] of parsed.data.ops.entries()) {
    const id = op.id ?? index
    const item = await local(op, id, io)
    if (item) results.push(item)
    else ops.push({ ...op, id })
  }
  let cut = false
  if (ops.length) {
    const location = ops.some((o) => o.cmd === 'worktree current' || o.cmd.startsWith('template '))
      ? await here(io.cwd)
      : undefined
    const response = await call(
      io,
      'POST',
      '/batch',
      BatchResponse,
      { ops, me: io.env.ORCA_AGENT_SESSION_ID || undefined, here: location },
      65000,
    )
    results.push(...response.results)
    cut = !!response.cut
  }
  io.out(JSON.stringify(boundedBatch(results, cut)) + '\n')
  return 0
}
