import { app, ipcMain } from 'electron'
import type { desktopOptions } from './desktop-options.js'
import type { startUpdates } from './updates.js'
import { rosetta } from './release.js'
import { DESKTOP_GET, DESKTOP_PATCH, UPDATE_NOW } from './commands.js'
export function listenDesktop(
  desktop: ReturnType<typeof desktopOptions>,
  update: ReturnType<typeof startUpdates> | undefined,
  fromPitter: (event: Electron.IpcMainInvokeEvent) => boolean,
  syncTray: () => void,
) {
  const state = () => ({
    options: desktop.get(),
    canCheck: !!update,
    rosetta: rosetta(process.platform, app.runningUnderARM64Translation),
    update: update?.news(),
  })
  ipcMain.handle(DESKTOP_GET, (e) => (fromPitter(e) ? state() : null))
  ipcMain.handle(DESKTOP_PATCH, (e, patch: unknown) => {
    if (!fromPitter(e)) return null
    const before = desktop.get().updateTrack
    if (desktop.save(patch).updateTrack !== before) update?.reset()
    syncTray()
    return state()
  })
  ipcMain.handle(UPDATE_NOW, (e) => {
    if (!fromPitter(e) || !update) return false
    update()
    return true
  })
}

// Remote windows do not get desktop settings IPC. The native menu owns this preference.
export function remoteTrack(desktop: ReturnType<typeof desktopOptions>, update: ReturnType<typeof startUpdates>) {
  return {
    current: desktop.get().updateTrack,
    set(updateTrack: 'stable' | 'nightly') {
      desktop.save({ updateTrack })
      update.reset()
    },
  }
}
