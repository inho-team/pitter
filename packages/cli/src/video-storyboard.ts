import { castShots } from './video-cast.js'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import * as z from 'zod'
import { args, json, required, text, UsageError } from './args.js'
import type { Io } from './io.js'
import { print } from './lookup.js'

const field = z.string().trim().min(1).max(500)
export const storyboardData = z.object({
  shots: z
    .array(
      z.object({
        visual: field,
        camera: field,
        narration: field,
        speaker: z.string().trim().min(1).max(20).optional(),
      }),
    )
    .min(1)
    .max(100),
})
/** Treat generated text only as content. File names and scene parameters are supplied here. */
export async function storyboard(argv: string[], io: Io): Promise<0> {
  const { positionals, values } = args(argv, { out: text, cast: text, json }, 1)
  const dir = resolve(io.cwd, required('out', values.out))
  let data: unknown
  try {
    data = JSON.parse(readFileSync(resolve(io.cwd, positionals[0]!), 'utf8'))
  } catch {
    throw new UsageError('Cannot read the storyboard JSON.')
  }
  const parsed = storyboardData.safeParse(data)
  if (!parsed.success) throw new UsageError('Each shot needs narration, camera and visual text.')
  const shots = parsed.data.shots.map((shot, i) => {
    const match = /^([\p{L}\d ]{1,20})[:：]\s*(.+)$/u.exec(shot.narration)
    return {
      ...shot,
      id: 'n' + String(i + 1).padStart(2, '0'),
      speaker: shot.speaker ?? match?.[1]?.trim(),
      spoken: match?.[2] ?? shot.narration,
    }
  })
  const names = [...new Set(shots.flatMap((s) => (s.speaker ? [s.speaker] : [])))]
  if (names.length > 1 && shots.some((s) => !s.speaker)) throw new UsageError('Label every line in a conversation.')
  const ids = new Map(names.map((name, i) => [name, 'sp' + String(i + 1).padStart(2, '0')]))
  const speakers = names.length < 2 ? undefined : Object.fromEntries([...ids].map(([name, id]) => [id, { name }]))
  const lines = shots.map(({ id, spoken, speaker }) => ({
    id,
    narration: spoken,
    speaker: speakers && speaker ? ids.get(speaker) : undefined,
  }))
  const cast = castShots(values.cast === undefined ? undefined : resolve(io.cwd, required('cast', values.cast)), shots)
  const scenes = shots
    .filter((s) => cast.included(s.id))
    .map(
      ({ id, camera, visual, speaker }) =>
        cast.scene(id) ?? {
          kind: 'card',
          lines: [id],
          heading: camera,
          quote: { text: visual, ...(speaker ? { by: speaker } : {}) },
        },
    )
  const episode = join(dir, 'episode.json')
  try {
    mkdirSync(dir)
  } catch {
    throw new UsageError('Choose a new output folder with an existing parent.')
  }
  cast.save(dir)
  writeFileSync(
    episode,
    JSON.stringify(
      { channel: 'example', format: { aspect: '16:9', fps: 30 }, timing: cast.timing, speakers, lines, scenes },
      null,
      2,
    ),
    { flag: 'wx' },
  )
  writeFileSync(join(dir, 'shots.json'), JSON.stringify(shots, null, 2), { flag: 'wx' })
  print(io, values.json, { episode, lines: lines.length }, () => episode + '\n')
  return 0
}
