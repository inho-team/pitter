import { dialog, ipcMain } from 'electron'
import { unityController } from './unity-agent.js'
import { UNITY_STUDIO, UNITY_SNAPSHOT, UNITY_CHANGED } from './commands.js'

export function desktopUnity(ko: boolean, getWindow: () => Electron.BrowserWindow | undefined) {
  return unityController({
    changed() {
      const win = getWindow()
      if (win && !win.isDestroyed()) win.webContents.send(UNITY_CHANGED)
    },
    async choose() {
      const result = await dialog.showOpenDialog({
        properties: ['openDirectory'],
        title: ko ? '신뢰하는 Unity 프로젝트를 선택하세요.' : 'Choose a trusted Unity project',
      })
      return result.canceled ? undefined : result.filePaths[0]
    },
    async approve(path, action, editor) {
      const result = await dialog.showMessageBox({
        type: 'warning',
        message: ko ? '이 Unity 작업을 실행할까요?' : 'Run this Unity operation?',
        detail: [
          action,
          path,
          editor,
          ko
            ? 'Unity는 프로젝트 코드를 실행할 수 있습니다. 신뢰하는 복사본에서만 허용하세요.'
            : 'Unity can execute project code. Only allow a trusted copy.',
        ]
          .filter(Boolean)
          .join('\n'),
        buttons: ko ? ['취소', '한 번 허용'] : ['Cancel', 'Allow once'],
        cancelId: 0,
        defaultId: 0,
        noLink: true,
      })
      return result.response === 1
    },
  })
}
export function listenUnity(
  fromPitter: (event: Electron.IpcMainInvokeEvent) => boolean,
  controller: ReturnType<typeof desktopUnity>,
) {
  ipcMain.handle(UNITY_STUDIO, (event, input: unknown) => (fromPitter(event) ? controller.invoke(input) : null))
  ipcMain.handle(UNITY_SNAPSHOT, (event) => (fromPitter(event) ? controller.snapshot() : null))
}
