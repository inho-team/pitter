import { totalmem } from 'node:os'
import type { BrowserPage, BrowserPageAction } from '@pitter/protocol'
import type { Space } from './browser-agent-model.js'
import type { BrowserService } from './browser.js'
import { BrowserError } from './browser-url.js'

const protectedPage = (p: BrowserPage) => p.prompt || p.passkey || p.audible || p.openerId || p.devtools
const MINUTE = 60_000
export function researchLimit(bytes: number, critical: boolean) {
  if (critical) return 1
  const gib = bytes / 2 ** 30
  return gib <= 8 ? 2 : gib <= 16 ? 4 : gib <= 32 ? 6 : 8
}

/** All spaces share this budget. Interactive tabs cannot be evicted to satisfy a read. */
export class BrowserMemory {
  private readonly visits = new Map<string, { at: number; read: boolean; edited: boolean }>()
  private readers = 0
  private sweeping = false
  constructor(
    private browser: BrowserService,
    private now: () => number,
    private ram = totalmem(),
  ) {}
  private limit() {
    return researchLimit(this.ram, this.browser.agentHost?.memoryCritical() ?? false)
  }
  async research<T>(work: () => Promise<T>) {
    if (this.readers >= this.limit())
      throw new BrowserError('busy', 'The public page reading limit was reached. Retry after another read finishes.')
    this.readers++
    try {
      return await work()
    } finally {
      this.readers--
    }
  }
  forget(id: string) {
    this.visits.delete(id)
  }
  active(id: string) {
    this.browser.agentHost?.throttleAgent(id, false)
  }
  touch(id: string, action: BrowserPageAction['do']) {
    const previous = this.visits.get(id)
    const edited =
      !!previous?.edited || ['click', 'fill', 'press', 'upload', 'drag', 'select', 'dialog'].includes(action)
    this.visits.set(id, {
      at: this.now(),
      edited,
      read: !edited && (action === 'snapshot' || (action !== 'goto' && !!previous?.read)),
    })
  }
  // A takeover or a permission prompt interrupts the research session.
  reset(space: Space) {
    for (const page of this.browser.pagesOf(space.id)) this.forget(page.id)
  }
  async sweep(spaces: Map<string, Space>, drop: (id: string) => void) {
    const host = this.browser.agentHost
    if (!host || this.sweeping) return
    this.sweeping = true
    try {
      const now = this.now()
      const critical = host.memoryCritical()
      const pages = [...spaces.values()]
        .flatMap((s) =>
          this.browser
            .pagesOf(s.id)
            .filter((p) => !p.sleeping)
            .map((p) => {
              const visit = this.visits.get(p.id)
              return { s, p, visit, at: visit?.at ?? s.used, used: s.used }
            }),
        )
        .sort((a, b) => a.at - b.at)
      let excess = pages.filter((x) => x.visit?.read).length + this.readers - researchLimit(this.ram, critical)
      for (const { s, p, visit, at, used } of pages) {
        const eligible = () =>
          spaces.get(s.id) === s &&
          s.state === 'agent' &&
          !s.run &&
          !s.busy &&
          s.used === used &&
          this.visits.get(p.id) === visit &&
          this.browser.pagesOf(s.id).includes(p)
        if (!eligible() || protectedPage(p)) continue
        const idle = now - at
        const due = visit?.read ? idle >= (critical || excess > 0 ? 1 : 3) * MINUTE : now - used >= 30 * MINUTE
        if (!due && (!visit?.read || idle < MINUTE)) continue
        if (!(await host.canSleepAgent(p.id).catch(() => false)) || !eligible()) continue
        if (!due) {
          host.throttleAgent(p.id, true)
          continue
        }
        drop(p.id)
        this.browser.sleepPage(s.id, p.id)
        if (visit?.read) excess--
      }
    } finally {
      this.sweeping = false
    }
  }
}
