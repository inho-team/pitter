import { AgentUsageRequest } from '@pitter/protocol'
import * as z from 'zod'
import { args, text, json, UsageError } from './args.js'
import { call } from './client.js'
import type { Io } from './io.js'

function parse(op: string | undefined, rest: string[]) {
  if (op === 'budget') {
    const { values: v } = args(
      rest,
      { period: text, 'estimate-cents': text, 'warn-cents': text, 'limit-cents': text, json },
      0,
    )
    return {
      op,
      period: v.period,
      estimateCents: Number(v['estimate-cents']),
      ...(v['warn-cents'] !== undefined ? { warnCents: Number(v['warn-cents']) } : {}),
      ...(v['limit-cents'] !== undefined ? { limitCents: Number(v['limit-cents']) } : {}),
    }
  }
  if (op === 'report') {
    const {
      values: { json: _, ...query },
    } = args(rest, { period: text, date: text, json }, 0)
    return { op, ...query }
  }
  args(rest, { json }, 0)
  return { op }
}
export async function agentUsage(command: string | undefined, rest: string[], io: Io) {
  const request = AgentUsageRequest.safeParse(parse(command, rest))
  if (!request.success)
    throw new UsageError(
      'Choose report, budget or disable. Use day or month for reports, or day, month or session for budgets, a YYYY-MM-DD date and positive whole US cents. Set a warning or limit when budgeting.',
    )
  const { result } = await call(
    io,
    'POST',
    '/agent-usage',
    z.object({ result: z.record(z.string(), z.unknown()) }),
    request.data,
    610000,
  )
  io.out(JSON.stringify(result, null, rest.includes('--json') ? 0 : 2) + '\n')
  return 0
}
