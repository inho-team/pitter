import { dialog, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { OPEN_LOCAL_PROJECT } from './commands.js'

export function projectDialogs(window: () => BrowserWindow | undefined, ko: () => boolean) {
  let busy = false

  async function approveLocalProject(path: string) {
    const owner = window()
    if (!owner || !owner.isVisible() || busy || /[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(path)) return false
    busy = true
    try {
      const result = await dialog.showMessageBox(owner, {
        type: 'question',
        message: ko() ? '이 폴더를 Pitter에서 열까요?' : 'Open this folder in Pitter?',
        detail:
          path +
          '\n\n' +
          (ko()
            ? '봇이 이 폴더의 파일을 읽고 수정할 수 있습니다.'
            : 'Bots will be able to read and edit files in this folder.'),
        buttons: ko() ? ['취소', '폴더 열기'] : ['Cancel', 'Open folder'],
        cancelId: 0,
        defaultId: 0,
        noLink: true,
      })
      return result.response === 1 && owner === window() && !owner.isDestroyed()
    } finally {
      busy = false
    }
  }

  function listen(fromPitter: (event: IpcMainInvokeEvent) => boolean, open?: (path: string) => Promise<void>) {
    if (!open) return
    ipcMain.handle(OPEN_LOCAL_PROJECT, async (event) => {
      const owner = window()
      if (!owner || busy || !fromPitter(event)) return
      busy = true
      try {
        const choice = await dialog.showOpenDialog(owner, {
          properties: ['openDirectory'],
          title: ko() ? 'Pitter에서 열 폴더 선택' : 'Choose a folder to open in Pitter',
          buttonLabel: ko() ? '폴더 열기' : 'Open folder',
        })
        const path = choice.filePaths[0]
        if (!choice.canceled && path && owner === window() && fromPitter(event)) await open(path)
      } catch {
        if (!owner.isDestroyed())
          await dialog.showMessageBox(owner, {
            type: 'error',
            message: ko()
              ? '폴더를 열지 못했습니다. 접근 권한을 확인하고 다시 선택해 주세요.'
              : 'Couldn’t open the folder. Check your permissions and choose it again.',
          })
      } finally {
        busy = false
      }
    })
  }
  return { approveLocalProject, listen }
}
