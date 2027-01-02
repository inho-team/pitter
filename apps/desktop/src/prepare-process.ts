import { join } from 'node:path'
import { installProcessErrorLogging } from '@pitter/server'
import { restrictFolder } from './private-data.js'

export function prepareDesktopProcess() {
  installProcessErrorLogging()
  // Honor legacy isolation paths before opening any installed app data.
  for (const [k, v] of Object.entries(process.env))
    if (k.startsWith('KRILL_')) process.env[`PITTER_${k.slice('KRILL_'.length)}`] ??= v
  return process.env.PITTER_USER_DATA
}

export function configureControlHelper(here: string, packaged: boolean) {
  if (!packaged && process.platform === 'darwin') {
    process.env.PITTER_CONTROL_HELPER = join(here, 'native/pitter-control')
  }
}

/** PowerShell takes a few hundred milliseconds to start, so the window does not wait for it. */
export function privateData(path: string): string {
  restrictFolder(path).catch(() => console.error('Could not limit the data folder to this account.'))
  return path
}

// Let the first window render before launching the CLI probes. Discovery still runs if the renderer fails.
export function firstWindowPaint() {
  const { promise, resolve } = Promise.withResolvers<void>()
  const fallback = setTimeout(resolve, 3000)
  fallback.unref()
  return {
    promise,
    observe(win: import('electron').BrowserWindow | undefined) {
      win?.once('ready-to-show', () => {
        clearTimeout(fallback)
        resolve()
      })
    },
  }
}
