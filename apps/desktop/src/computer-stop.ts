import { createRequire } from 'node:module'
import { app, dialog } from 'electron'

type NativeStop = {
  arm(stop: () => void): void
  disarm(): void
  state(): 'armed' | 'unarmed' | 'secure'
}

/** Only the local Mac hosts the server. Hidden test windows never load the tap. */
export function computerStop(file: string) {
  let native: NativeStop | undefined
  let callback: (() => void) | undefined
  let confirming = false
  return {
    watch(stop: () => void) {
      callback = stop
      return () => {
        callback = undefined
        native?.disarm()
      }
    },
    state() {
      try {
        if (!callback) return 'unarmed' as const
        native ??= createRequire(import.meta.url)(file) as NativeStop
        native.arm(callback)
        return native.state()
      } catch {
        return 'unarmed' as const
      }
    },
    async confirm(action: 'stop' | 'resume') {
      if (confirming) return false
      confirming = true
      try {
        const ko = app.getLocale().startsWith('ko')
        const message =
          action === 'stop'
            ? ko
              ? '모든 채팅에서 앱 조작을 멈출까요?'
              : 'Stop app control in all chats?'
            : ko
              ? '앱 조작 요청을 다시 받을까요? 기존 허용은 복구되지 않아요.'
              : 'Allow new app control requests? Previous permissions will stay revoked.'
        const result = await dialog.showMessageBox({
          type: 'question',
          message,
          buttons: ko ? ['취소', '확인'] : ['Cancel', 'Confirm'],
          defaultId: 0,
          cancelId: 0,
        })
        return result.response === 1
      } finally {
        confirming = false
      }
    },
  }
}
