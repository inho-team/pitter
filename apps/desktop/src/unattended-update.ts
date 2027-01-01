import type { DesktopOptions, DesktopUpdate } from '@pitter/protocol'
import { app, powerMonitor, webContents, type BrowserWindow } from 'electron'
import { unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { readReceipt, writeReceipt } from './verified-release.js'

/** Nobody touched the keyboard or mouse for this long. */
const IDLE_SECONDS = 10 * 60
const ASK_MS = 5000

/** Whether the screen would ask about unsaved changes. The same event as when quitting, so the answer is the same too. */
export async function unsaved(w: Pick<BrowserWindow, 'isDestroyed' | 'webContents'> | undefined): Promise<boolean> {
  if (!w || w.isDestroyed()) return false
  let timer: ReturnType<typeof setTimeout> | undefined
  // A screen that does not answer may hold text.
  const silent = new Promise<boolean>((done) => (timer = setTimeout(done, ASK_MS, true)))
  const asked = w.webContents
    .executeJavaScript("!window.dispatchEvent(new Event('beforeunload', { cancelable: true }))")
    .then((prevented) => prevented !== false)
  try {
    return await Promise.race([asked, silent])
  } catch {
    return true
  } finally {
    clearTimeout(timer)
  }
}

/** Whether nobody is using this computer and quitting would interrupt nothing. */
export async function unused(window: () => BrowserWindow | undefined, busy: () => Promise<boolean>): Promise<boolean> {
  if (powerMonitor.getSystemIdleTime() < IDLE_SECONDS || (await busy())) return false
  // Someone may be listening or watching without touching anything.
  if (webContents.getAllWebContents().some((c) => c.isCurrentlyAudible())) return false
  return !(await unsaved(window()))
}

type Install = (version: string, still: () => Promise<boolean>) => Promise<boolean>

/** Installs a downloaded update without asking while the computer is not in use. Call the returned function regularly. */
export function unattendedUpdate({
  options,
  news,
  free,
  install,
}: {
  options: () => DesktopOptions
  news: () => DesktopUpdate | undefined
  free: () => Promise<boolean>
  /** still tells whether it may go on after the slow preparation. */
  install: Install
}) {
  const file = join(app.getPath('userData'), 'unattended-update.txt')
  let running = false
  /** allowed: whether it may install now. Asked again right before quitting. */
  return async (allowed = free) => {
    const update = news()
    if (running || options().automaticUpdateMode !== 'install' || update?.phase !== 'verified') return
    if (update.snoozedUntil && Date.parse(update.snoozedUntil) > Date.now()) return
    running = true
    try {
      // One attempt per version. If it does not work, the app must not keep restarting itself.
      if (readReceipt(file) === update.version || !(await allowed())) return
      writeReceipt(file, update.version)
      let returned = false
      const started = await install(update.version, async () => {
        returned = !(await allowed().catch(() => false))
        return !returned
      })
      if (!started || returned) unlinkSync(file)
    } catch {
      // The offer stays on screen, so the user can install it.
    } finally {
      running = false
    }
  }
}
