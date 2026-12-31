import type { DaemonLinks } from './daemon-links.js'

const CHECK_MS = 60_000

/** Moves linked computers to the daemon inside this app, one at a time, when nothing on them would be interrupted. */
export function autoUpdateDaemons({
  links,
  enabled,
  busy,
  log,
  everyMs = CHECK_MS,
}: {
  links: Pick<DaemonLinks, 'outdated' | 'update' | 'skip'>
  enabled: () => boolean
  /** Agents are working on that device. */
  busy: (hostId: string) => boolean
  log: (line: string) => void
  everyMs?: number
}): () => void {
  let running = false
  let stopped = false
  async function check() {
    if (running || !enabled()) return
    running = true
    try {
      for (const id of links.outdated()) {
        // Things may have changed while the previous device was updating.
        if (stopped || !enabled()) return
        if (busy(id)) continue
        try {
          await links.update(id)
        } catch (e) {
          if (stopped) return
          // The user can still update it in settings.
          links.skip(id)
          log(`automatic Pitter daemon update failed: ${id.slice(0, 8)} ${(e as Error).message}`)
        }
      }
    } finally {
      running = false
    }
  }
  const timer = setInterval(() => void check(), everyMs)
  timer.unref()
  return () => {
    stopped = true
    clearInterval(timer)
  }
}
