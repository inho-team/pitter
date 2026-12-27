import { dialog } from 'electron'
import { loadRemote, saveRemote } from './remote.js'

export const startupModeItems = (remote: boolean, remoteFile: string, ko: () => boolean) =>
  process.env.PITTER_REMOTE || process.env.PITTER_REMOTE_URL
    ? []
    : [
        {
          label: remote
            ? ko()
              ? '이 컴퓨터에서 서버 실행…'
              : 'Run Server on This Computer…'
            : ko()
              ? '다른 컴퓨터에 연결…'
              : 'Connect to Another Computer…',
          click: async () => {
            const answer = await dialog.showMessageBox({
              message: remote
                ? ko()
                  ? '다음 실행부터 이 컴퓨터에서 Pitter 서버를 시작할까요?'
                  : 'Start the Pitter server on this computer next time?'
                : ko()
                  ? '다음 실행부터 로컬 서버를 끄고 다른 컴퓨터에 연결할까요?'
                  : 'Connect to another computer next time and leave the local server off?',
              detail: ko()
                ? '앱을 완전히 종료한 뒤 다시 열면 적용됩니다. 두 서버의 데이터는 별도로 유지됩니다.'
                : 'Quit and reopen Pitter to apply. Each server keeps its own data.',
              buttons: ko() ? ['변경', '취소'] : ['Change', 'Cancel'],
              cancelId: 1,
              defaultId: 1,
            })
            if (answer.response !== 0) return
            try {
              saveRemote(remoteFile, loadRemote(remoteFile), !remote)
            } catch {
              dialog.showErrorBox(
                'Pitter',
                ko() ? '실행 모드를 저장하지 못했습니다.' : 'Could not save the startup mode.',
              )
            }
          },
        },
      ]
