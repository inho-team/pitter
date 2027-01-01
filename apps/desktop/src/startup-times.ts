import { readFileSync } from 'node:fs'
import { writeJsonAtomic } from './atomic-json.js'

export type StartupStep = 'lock' | 'ready' | 'splash' | 'server' | 'window' | 'painted'
type Run = { version: string; at: string; steps: Partial<Record<StartupStep, number>> }

/** Runs kept in the file. An installed Windows app has no console, so this is how a slow start can be looked at later. */
const KEEP = 20

function earlier(file: string): Run[] {
  try {
    const all: unknown = JSON.parse(readFileSync(file, 'utf8'))
    return Array.isArray(all) ? (all as Run[]) : []
  } catch {
    return []
  }
}

/** Records how long after the process was created each step of the start was reached (ms). It holds no paths or names. */
export function startupTimes(created: number, version: string, now: () => number = Date.now) {
  const steps: Run['steps'] = {}
  let saved = false
  const mark = (step: StartupStep) => {
    steps[step] ??= Math.round(now() - created)
  }
  return {
    mark,
    /** Call when a window is up. Only the first one counts. A failed write must not disturb the start. */
    painted(file: string) {
      if (saved) return
      saved = true
      mark('painted')
      const run: Run = { version, at: new Date(created).toISOString(), steps: { ...steps } }
      console.info('[pitter] startup', JSON.stringify(run.steps))
      try {
        writeJsonAtomic(file, [...earlier(file), run].slice(-KEEP))
      } catch {
        console.warn('[pitter] Could not save startup times')
      }
    },
  }
}
