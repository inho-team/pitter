import { watch, type FSWatcher } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import * as z from 'zod'
import { read, saveSetting } from '../clients.js'
import type { ScreenPermission } from './hub.js'

const Setting = z.object({ enabled: z.boolean() })
const Permission = z.object({ screen: z.boolean(), input: z.boolean() })

/**
 * The screen module's on/off state and the last checked permissions.
 * The `screen` command runs in a separate process, so it talks to the running daemon through a file.
 */
export class ScreenSetting {
  private readonly file: string
  private readonly statusFile: string
  private broken = false

  constructor(
    dir: string,
    private readonly log: (line: string) => void = console.error,
  ) {
    this.file = join(dir, 'screen.json')
    this.statusFile = join(dir, 'screen-status.json')
  }

  /** Another process may have changed it, so always look at the file. If it cannot be read, it is off. */
  get(): boolean {
    try {
      const on = read(this.file, Setting)?.enabled ?? false
      this.broken = false
      return on
    } catch {
      // Checked every second, so log only once.
      if (!this.broken) this.log('Could not read screen.json, keeping the screen off')
      this.broken = true
      return false
    }
  }

  /** Saves replace the file. Directory events can be coalesced or missed, so recheck independently. */
  watch(changed: () => void, enabled: () => boolean) {
    let watcher: FSWatcher | undefined
    let timer: NodeJS.Timeout
    let stopped = false
    const check = () => {
      if (stopped) return
      changed()
      clearTimeout(timer)
      // Leave headroom for both sockets to close within the two-second revocation deadline.
      if (!stopped) timer = setTimeout(check, enabled() ? 250 : 1000).unref()
    }
    const fallback = () => this.log('Screen switch notifications unavailable. Checking the setting periodically.')
    try {
      watcher = watch(dirname(this.file), { persistent: false }, (_, name) => {
        if (!name || name === basename(this.file)) check()
      })
      watcher.on('error', () => {
        watcher?.close()
        fallback()
      })
    } catch {
      fallback()
    }
    check()
    return () => {
      stopped = true
      clearTimeout(timer)
      watcher?.close()
    }
  }

  set(on: boolean): void {
    saveSetting(this.file, { enabled: on })
  }

  /** The permissions last reported by the screen app. Absent if never checked or unreadable. */
  permission(): ScreenPermission | undefined {
    try {
      return read(this.statusFile, Permission)
    } catch {
      return undefined
    }
  }

  setPermission(permission: ScreenPermission): void {
    saveSetting(this.statusFile, permission)
  }
}
