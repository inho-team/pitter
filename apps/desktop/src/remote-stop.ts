import { app, dialog, globalShortcut, MessageChannelMain, type BrowserWindow } from 'electron'
import { sameOrigin } from './remote.js'
import { REMOTE_PAUSE } from './commands.js'
import { windowsStop } from './computer-stop.js'

// Keep the pairing cookie in the remote page. Only a pause can cross this channel.
async function requestPause(win: BrowserWindow | undefined, origin: string) {
  if (!win || win.isDestroyed() || !sameOrigin(win.webContents.getURL(), origin)) return false
  const { port1, port2 } = new MessageChannelMain()
  try {
    return await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), 5000)
      port1.once('message', ({ data }) => {
        clearTimeout(timer)
        resolve(data === true)
      })
      port1.start()
      win.webContents.postMessage(REMOTE_PAUSE, origin, [port2])
    })
  } finally {
    port1.close()
  }
}

export function installRemoteStop(window: () => BrowserWindow | undefined, origin: () => string, ko: boolean) {
  const warn = (message: string) => dialog.showMessageBox({ type: 'warning', title: 'Pitter', message })
  let pending = false
  const stop = async () => {
    if (pending) return
    pending = true
    try {
      if (!(await requestPause(window(), origin()).catch(() => false)))
        await warn(
          ko
            ? '정지 여부를 확인하지 못했습니다. Mac에서 Control+Option+Command+Esc를 누르세요.'
            : 'Stop was not confirmed. Press Control+Option+Command+Esc on the Mac.',
        )
    } finally {
      pending = false
    }
  }
  const guard = windowsStop(globalShortcut)
  try {
    guard.arm(stop)
    if (guard.state() === 'armed') {
      app.once('will-quit', () => guard.disarm())
      return
    }
  } catch {
    // Report registration errors the same way as a shortcut conflict.
  }
  guard.disarm()
  void warn(
    ko
      ? 'Ctrl+Alt+Shift+F10를 등록할 수 없습니다. Mac에서 Control+Option+Command+Esc로 정지하세요.'
      : 'Ctrl+Alt+Shift+F10 is unavailable. Use Control+Option+Command+Esc on the Mac to stop input.',
  )
}
