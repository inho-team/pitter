import { koreanText } from '@pitter/protocol'
import { QuarantinedDatabase } from '@pitter/server'
import type { App, Dialog } from 'electron'

/** Without a dialog, as in a hidden test app, the error is printed. A dialog nobody can close would block the process. */
export function startupError(
  error: unknown,
  ko: boolean,
  dialog: Pick<Dialog, 'showErrorBox' | 'showMessageBoxSync'> | undefined,
  app: Pick<App, 'quit' | 'relaunch' | 'exit'>,
  splash?: { close(): void },
) {
  splash?.close()
  if (!dialog) {
    console.error('[pitter] Could not start', error)
    return app.exit(1)
  }
  const title = ko ? 'Pitter를 시작할 수 없습니다.' : 'Pitter could not start'
  try {
    if (error instanceof QuarantinedDatabase) {
      const choice = dialog.showMessageBoxSync({
        type: 'error',
        title,
        message: ko ? '손상된 데이터베이스를 별도로 보관했습니다.' : 'The damaged database has been set aside.',
        detail:
          error.message +
          '\n\n' +
          (ko
            ? '백업을 복원하려면 종료하세요. 새 데이터베이스로 다시 시작하면 기존 데이터는 불러오지 않습니다.'
            : 'Quit to restore a backup. Restarting with an empty database will not load your previous data.'),
        buttons: ko ? ['종료', '새 데이터베이스로 다시 시작'] : ['Quit', 'Restart with Empty Database'],
        defaultId: 0,
        cancelId: 0,
      })
      if (choice === 1) {
        try {
          error.startEmpty()
          app.relaunch()
        } catch (retryError) {
          dialog.showErrorBox(title, String(retryError))
        }
      }
    } else {
      const message = error instanceof Error ? error.message : String(error)
      dialog.showErrorBox(title, ko ? koreanText(message) : message)
    }
  } finally {
    app.quit()
  }
}
