import { ipcMain, powerMonitor } from 'electron'
import { ASSISTANT_UNLOCK } from './commands.js'

// Never expose this capability to remote screens. A lock/unlock cycle
// invalidates an utterance even if the renderer was suspended throughout.
export function listenAssistantLock(trusted: (e: Electron.IpcMainEvent) => boolean) {
  let generation = 0
  let locked = false
  let suspended = false
  const block = () => {
    locked = true
    generation++
  }
  powerMonitor.on('lock-screen', block)
  powerMonitor.on('suspend', () => {
    suspended = true
    generation++
  })
  powerMonitor.on('resume', () => {
    suspended = false
    generation++
  })
  powerMonitor.on('unlock-screen', () => {
    locked = false
    generation++
  })
  ipcMain.on(ASSISTANT_UNLOCK, (event) => {
    const state = trusted(event) && !locked && !suspended ? powerMonitor.getSystemIdleState(1) : 'unknown'
    event.returnValue = state === 'active' || state === 'idle' ? generation : null
  })
}
