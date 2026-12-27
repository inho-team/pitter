import { copyFileSync, constants, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import * as z from 'zod'
import { UsageError } from './args.js'

const casting = z.strictObject({
  timing: z.strictObject({ lead_in: z.number().min(0).max(30), outro: z.number().min(0).max(30) }).optional(),
  voices: z
    .record(
      z.string(),
      z.strictObject({
        voice: z
          .string()
          .trim()
          .min(1)
          .max(80)
          .regex(/^[\p{L}\p{N} ()_-]+$/u),
        rate: z.int().min(80).max(350).optional(),
      }),
    )
    .default({}),
  footage: z
    .record(
      z.string(),
      z
        .strictObject({
          clip: z.string().regex(/\.mp4$/i),
          rights: z.string().trim().min(1).max(1000),
          through: z.string().optional(),
          in: z.number().nonnegative().default(0),
          out: z.number().positive(),
        })
        .refine((c) => c.out > c.in),
    )
    .default({}),
})

type Shot = { id: string; speaker?: string }
function load(file: string) {
  try {
    return casting.parse(JSON.parse(readFileSync(file, 'utf8')))
  } catch {
    throw new UsageError('Check the cast file, voice names, clip rights and trim points.')
  }
}

/** File access is directed solely by the editor's manifest, never by generated shot text. */
export function castShots(file: string | undefined, shots: Shot[]) {
  const cast = file ? load(file) : undefined
  const voices: Record<string, { voice: string; rate?: number }> = {}
  const clips = new Map<
    string,
    { path: string; scene: { kind: 'footage'; lines: string[]; clip: string; rights: string; in: number; out: number } }
  >()
  const covered = new Set<string>()
  if (cast && file) {
    for (const [id, entry] of Object.entries(cast.footage)) {
      const first = shots.findIndex((s) => s.id === id)
      const last = entry.through === undefined ? first : shots.findIndex((s) => s.id === entry.through)
      if (first < 0 || last < first) throw new UsageError('Unknown or reversed shot range in cast file: ' + id)
      const lines = shots.slice(first, last + 1).map((s) => s.id)
      for (const line of lines) {
        if (covered.has(line)) throw new UsageError('Overlapping footage at ' + line)
        covered.add(line)
      }
      const path = resolve(dirname(file), entry.clip)
      if (!statSync(path, { throwIfNoEntry: false })?.isFile()) throw new UsageError('Missing MP4 for ' + id)
      clips.set(id, {
        path,
        scene: { in: entry.in, out: entry.out, rights: entry.rights, kind: 'footage', lines, clip: id + '.mp4' },
      })
    }
    if (Object.keys(cast.voices).length) {
      for (const { id, speaker } of shots) {
        if (!speaker || !Object.hasOwn(cast.voices, speaker)) throw new UsageError('Missing voice assignment for ' + id)
        voices[id] = cast.voices[speaker]!
      }
    }
  }
  return {
    timing: cast?.timing,
    included: (id: string) => !covered.has(id) || clips.has(id),
    scene: (id: string) => clips.get(id)?.scene,
    save(dir: string) {
      for (const { path, scene } of clips.values()) copyFileSync(path, join(dir, scene.clip), constants.COPYFILE_EXCL)
      if (Object.keys(voices).length)
        writeFileSync(join(dir, 'voices.json'), JSON.stringify(voices, null, 2), { flag: 'wx' })
    },
  }
}
