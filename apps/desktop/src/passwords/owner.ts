import { app, BrowserWindow, systemPreferences } from 'electron'
import type { PasswordCheck } from '@pitter/protocol'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'

export type Owner = { check(): Promise<PasswordCheck>; confirm(reason: string, always?: boolean): Promise<boolean> }
function verifier(check: Owner['check'], authorize: (message: string) => Promise<boolean>): Owner {
  let validUntil = 0
  return {
    check,
    async confirm(reason, always) {
      if (!always && Date.now() < validUntil) return true
      validUntil = 0
      try {
        if (!(await authorize(reason))) return false
        validUntil = Date.now() + 300000
        return true
      } catch {
        return false
      }
    },
  }
}
export function windowsOwner(run: (args: string[]) => Promise<string>, handle: () => bigint | undefined): Owner {
  return verifier(
    async () =>
      (await run([]).catch(() => '')).trim() === 'available' ? 'windows-hello' : 'windows-hello-unavailable',
    async () => {
      const id = handle()
      if (!id) return false
      await run([String(id)])
      return true
    },
  )
}
export function desktopOwner(here: string): Owner {
  if (process.platform === 'win32') {
    const path = join(
      app.isPackaged ? join(process.resourcesPath, 'node') : join(here, 'native/windows'),
      'pitter-consent.exe',
    )
    return windowsOwner(
      async (args) => (await promisify(execFile)(path, args, { windowsHide: true, timeout: 120000 })).stdout,
      () => BrowserWindow.getFocusedWindow()?.getNativeWindowHandle().readBigUInt64LE(),
    )
  }
  const check = async (): Promise<PasswordCheck> => {
    if (process.platform !== 'darwin') return 'none'
    try {
      if (systemPreferences.canPromptTouchID()) return 'touch-id'
      const { stdout } = await promisify(execFile)('/usr/sbin/ioreg', ['-r', '-c', 'AppleBiometricSensor', '-d', '1'], {
        timeout: 3000,
      })
      return stdout.trim() ? 'touch-id-unavailable' : 'none'
    } catch {
      return 'touch-id-unavailable'
    }
  }
  return verifier(check, async (message) => {
    const mode = await check()
    if (mode !== 'touch-id') return mode === 'none'
    await systemPreferences.promptTouchID(message)
    return true
  })
}
