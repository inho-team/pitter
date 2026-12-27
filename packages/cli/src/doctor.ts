import { DoctorState, DraftName } from '@pitter/protocol'
import { args, flat, json, text, UsageError } from './args.js'
import { call, CliError } from './client.js'
import type { Io } from './io.js'
import { skillNames, skillGuide } from './skills.js'

export function missingReferences(guide: string, names: string[]) {
  const refs = [...guide.matchAll(/(?:pitter skills get |(?:^|[\s/`])skills\/)(pitter-[a-z0-9-]+)(?:\.md)?/gm)]
  return [...new Set(refs.map((m) => m[1]!).filter((name) => !names.includes(name)))]
}

export const readDoctor = (io: Io) => call(io, 'GET', '/skills/doctor', DoctorState, undefined, 2000)

export async function doctor(argv: string[], io: Io) {
  const { values } = args(argv, { json, 'mark-reviewed': text, model: text }, 0)
  const names = skillNames()
  const name = values['mark-reviewed']
  if (name !== undefined && !names.includes(name) && !DraftName.safeParse(name).success)
    throw new UsageError('Unknown skill or template.')
  if (!name && values.model) throw new UsageError('--model requires --mark-reviewed.')
  let state: DoctorState = await readDoctor(io).catch((error: unknown) => {
    if (name || !(error instanceof CliError)) throw error
    io.err('Review history unavailable. ' + flat(error.message) + '\n')
    return { models: [], reviewed: {} }
  })
  if (name) {
    const model = values.model ?? state.models.toSorted((a, b) => b.lastSeenAt - a.lastSeenAt)[0]?.id
    if (!model || !state.models.some((m) => m.id === model))
      throw new UsageError('Choose a model already used in Pitter.')
    if (!(await io.confirm?.('mark reviewed ' + name + ' ' + flat(model))))
      throw new CliError('User approval required. No review was recorded.', 'waiting_approval')
    state = await call(io, 'POST', '/skills/doctor', DoctorState, { name, model, approved: true })
  }
  const rows = names.map((name) => {
    const reviewed = state.reviewed[name] ?? null
    const newModels = reviewed ? state.models.filter((m) => m.firstSeenAt > reviewed.at).map((m) => m.id) : []
    const missing = missingReferences(skillGuide(name)!, names)
    return { name, reviewed, status: !reviewed ? 'unknown' : newModels.length ? 'stale' : 'ok', newModels, missing }
  })
  io.out(
    (values.json
      ? JSON.stringify(rows)
      : rows
          .map(({ name, reviewed, status, newModels, missing }) =>
            [
              name,
              reviewed
                ? 'reviewed ' + flat(reviewed.model) + ' · ' + new Date(reviewed.at).toISOString().slice(0, 10)
                : 'never reviewed',
              status,
              newModels.length ? '(' + newModels.map(flat).join(', ') + ')' : '',
              missing.length ? 'missing: ' + missing.join(', ') : '',
            ]
              .filter(Boolean)
              .join('  '),
          )
          .join('\n')) + '\n',
  )
}
