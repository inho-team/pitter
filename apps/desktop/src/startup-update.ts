import type { DesktopOptions, DesktopUpdate } from '@pitter/protocol'
import type { Splash } from './splash.js'

/** Without an answer by then, Pitter opens and the check goes on in the background. */
export const CHECK_MS = 2500
/** The same for a download that stopped moving. */
export const STALL_MS = 15_000

export type StartView = Pick<Splash, 'show' | 'onSkip'>

/**
 * Installs a new version before Pitter opens, if the user chose to have updates installed without asking.
 * Resolves when Pitter may open. After an install the app is already quitting by then.
 */
export async function updateAtStart({
  options,
  view,
  held,
  check,
  install,
  watch,
}: {
  options: () => DesktopOptions
  view: StartView
  /** Whether an install would interrupt something that kept running while Pitter was closed. */
  held: () => Promise<boolean>
  /** Finds and downloads. Reports its steps to the watcher and never rejects. */
  check: () => Promise<void>
  /** Installs what was downloaded. wanted is asked before anything that cannot be undone. */
  install: (wanted: () => Promise<boolean>) => Promise<void>
  /** Sets who is told about each step. undefined stops it. */
  watch: (tell: ((news: DesktopUpdate | undefined) => void) | undefined) => void
}): Promise<void> {
  if (options().automaticUpdateMode !== 'install' || (await held().catch(() => true))) return
  let waiting = true
  let installing = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const left = Promise.withResolvers<void>()
  const limit = (ms?: number) => {
    clearTimeout(timer)
    if (ms) timer = setTimeout(left.resolve, ms)
  }
  view.show({ step: 'checking' })
  view.onSkip(left.resolve)
  watch((news) => {
    if (!news || news.phase === 'checking') return
    installing = news.phase === 'installing'
    limit(installing ? undefined : STALL_MS)
    if (news.phase === 'downloading')
      view.show({ step: 'downloading', version: news.version, progress: news.progress ?? 0 })
    if (installing) view.show({ step: 'installing' })
  })
  limit(CHECK_MS)
  const work = check().then(() => (waiting ? install(async () => waiting) : undefined))
  const quitting = await Promise.race([work.then(() => installing), left.promise.then(() => false)])
  waiting = false
  limit()
  watch(undefined)
  if (!quitting) view.show({ step: 'starting' })
}
