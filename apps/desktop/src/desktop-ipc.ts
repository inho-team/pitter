import { isStoreBuild } from './store-build.js'
import { app, ipcMain, shell } from 'electron'
import { openExternalLink } from './open-external.js'
import type { desktopOptions } from './desktop-options.js'
import type { startUpdates } from './updates.js'
import { sameOrigin } from './remote.js'
import { rosetta } from './release.js'
import { OPEN_PREVIEW, DESKTOP_GET, DESKTOP_PATCH, UPDATE_ACT, UPDATE_GET, UPDATE_NOW } from './commands.js'
export function listenDesktop(
  desktop: ReturnType<typeof desktopOptions>,
  update: ReturnType<typeof startUpdates> | undefined,
  fromPitter: (event: Electron.IpcMainInvokeEvent) => boolean,
  syncTray: () => void,
  resolvePreview?: (request: unknown) => Promise<string | undefined>,
) {
  ipcMain.handle(OPEN_PREVIEW, async (e, request: unknown) => {
    if (!fromPitter(e) || !e.sender.isFocused()) return false
    const file = await resolvePreview?.(request).catch(() => undefined)
    if (!file || !fromPitter(e) || !e.sender.isFocused()) return false
    return (await shell.openPath(file)) === ''
  })
  const state = (): import('@pitter/protocol').DesktopState => ({
    options: desktop.get(),
    canCheck: !!update,
    rosetta: rosetta(process.platform, app.runningUnderARM64Translation),
    update: update?.news(),
  })
  ipcMain.handle(DESKTOP_GET, (e) => (fromPitter(e) ? state() : null))
  ipcMain.handle(DESKTOP_PATCH, (e, patch: unknown) => {
    if (!fromPitter(e)) return null
    const before = desktop.get()
    const after = desktop.save(patch)
    if (after.updateTrack !== before.updateTrack) update?.reset()
    else if (after.automaticUpdateMode !== before.automaticUpdateMode) update?.refresh()
    syncTray()
    return state()
  })
  listenUpdates(update, fromPitter)
}

export function listenRemoteUpdates(
  update: ReturnType<typeof startUpdates>,
  contents: () => Electron.WebContents | undefined,
  origin: () => string | undefined,
) {
  listenUpdates(update, (e) => {
    const expected = origin()
    return (
      !!expected &&
      e.sender === contents() &&
      e.senderFrame === e.sender.mainFrame &&
      sameOrigin(e.senderFrame.url, expected)
    )
  })
}

// Until a product ID is assigned, open the Store's updates page.
const storeNews = { store: true, version: '', phase: 'available', ready: false, notes: [] } as const
function listenUpdates(
  update: ReturnType<typeof startUpdates>,
  fromPitter: (event: Electron.IpcMainInvokeEvent) => boolean,
) {
  ipcMain.handle(UPDATE_GET, (e) => (fromPitter(e) ? { update: isStoreBuild() ? storeNews : update?.news() } : null))
  ipcMain.handle(UPDATE_ACT, async (e, action: unknown, version: unknown) => {
    if (!fromPitter(e) || !e.sender.isFocused() || typeof version !== 'string') return false
    if (isStoreBuild()) {
      if (action !== 'openStore') return false
      // The Microsoft Store app takes the update, so this is not a web address.
      await openExternalLink('ms-windows-store://downloadsandupdates', ['ms-windows-store:'])
      return true
    }
    if (!update || (action !== 'openRelease' && action !== 'later' && action !== 'download' && action !== 'install'))
      return false
    return update.act(action, version)
  })
  ipcMain.handle(UPDATE_NOW, (e) => {
    if (!fromPitter(e) || isStoreBuild() || !update) return false
    update()
    return true
  })
}

// Remote windows do not get desktop settings IPC. The native menu owns this preference.
export function remoteTrack(
  desktop: ReturnType<typeof desktopOptions>,
  update: NonNullable<ReturnType<typeof startUpdates>>,
) {
  return {
    current: desktop.get().updateTrack,
    set(updateTrack: 'stable' | 'nightly') {
      desktop.save({ updateTrack })
      update.reset()
    },
  }
}
