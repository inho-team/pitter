import { DesktopOptions, defaultDesktopOptions } from '@pitter/protocol'
import { writeJsonAtomic } from './atomic-json.js'
import { readFileSync } from 'node:fs'

export function desktopOptions(file: string) {
  function load() {
    try {
      const data = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
      const out = { ...defaultDesktopOptions }
      for (const [key, schema] of Object.entries(DesktopOptions.shape)) {
        const field = schema.safeParse(data[key])
        if (field.success && field.data !== undefined) Object.assign(out, { [key]: field.data })
      }
      return out
    } catch {
      return { ...defaultDesktopOptions }
    }
  }
  let current = load()
  return {
    get: () => ({ ...current }),
    save(input: unknown) {
      const patch = DesktopOptions.partial().parse(input)
      const next = DesktopOptions.parse({ ...current, ...patch })
      writeJsonAtomic(file, next)
      current = next
      return { ...current }
    },
  }
}

export function releaseAction(options: DesktopOptions, published: unknown, manual: boolean, now = Date.now()) {
  if (manual) return 'notify'
  if (options.automaticUpdateMode === 'off') return 'off'
  if (options.updateDelayDays) {
    const timestamp = typeof published === 'string' ? Date.parse(published) : NaN
    if (!Number.isFinite(timestamp) || now < timestamp + options.updateDelayDays * 86400000) return 'off'
  }
  return options.automaticUpdateMode === 'install' ? 'auto' : options.automaticUpdateMode
}

export { verifiedRelease } from './verified-release.js'
