import { join } from 'node:path'
import { createRequire } from 'node:module'
import { app, dialog, globalShortcut } from 'electron'

type NativeStop = {
  arm(stop: () => void): void
  disarm(): void
  state(): 'armed' | 'unarmed' | 'secure'
}

export function windowsStop(keys: Pick<typeof globalShortcut, 'register' | 'unregister' | 'isRegistered'>): NativeStop {
  const key = 'Control+Alt+Shift+F10'
  const alias = 'Control+Alt+Shift+Escape'
  let aliasOwned = false
  let owned = false
  return {
    arm(stop) {
      if (owned && keys.isRegistered(key)) return
      owned = keys.register(key, stop)
      // F10 is advertised by the UI. The Escape alias is optional on systems
      // where another application or Windows reserves it.
      if (owned && !aliasOwned) {
        try {
          aliasOwned = keys.register(alias, stop)
        } catch {
          aliasOwned = false
        }
      }
    },
    disarm() {
      if (aliasOwned) keys.unregister(alias)
      aliasOwned = false
      if (owned) keys.unregister(key)
      owned = false
    },
    state() {
      return owned && keys.isRegistered(key) ? 'armed' : 'unarmed'
    },
  }
}

/** Never register global keys in an isolated test window. */
export function computerStop(here: string, hidden: boolean) {
  if (hidden) return {}
  if (process.platform === 'win32') return { computerGuard: nativeGuard(() => windowsStop(globalShortcut)) }
  if (process.platform !== 'darwin') return {}
  const file = join(app.isPackaged ? process.resourcesPath : join(here, 'native'), 'trackpad.node')
  return { computerGuard: nativeGuard(() => createRequire(import.meta.url)(file) as NativeStop) }
}

function nativeGuard(load: () => NativeStop) {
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
        native ??= load()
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
