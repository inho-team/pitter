import type { PasswordPrefs } from '@pitter/protocol'
import { app, dialog } from 'electron'
import { readFileSync } from 'node:fs'

export function loadPasswordPrefs(file: string, ko: () => boolean): PasswordPrefs {
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8')) as Partial<PasswordPrefs>
    if (
      saved &&
      typeof saved === 'object' &&
      !Array.isArray(saved) &&
      (saved.offer === undefined || typeof saved.offer === 'boolean') &&
      (saved.confirmFill === undefined || typeof saved.confirmFill === 'boolean')
    ) {
      return { offer: saved.offer !== false, confirmFill: saved.confirmFill === true }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { offer: true, confirmFill: false }
  }
  // The browser host is constructed before Electron can show dialogs or read the locale.
  void app.whenReady().then(() =>
    dialog.showMessageBox({
      type: 'warning',
      message: ko()
        ? '비밀번호 설정을 읽지 못했습니다. 저장된 비밀번호를 채우기 전에 본인 확인을 요청합니다.'
        : 'Unable to read password settings. Pitter will ask you to verify your identity before filling saved passwords.',
    }),
  )
  return { offer: true, confirmFill: true }
}
