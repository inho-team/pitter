import { installProcessErrorLogging } from '@pitter/server'

export function prepareDesktopProcess() {
  installProcessErrorLogging()
  // Honor legacy isolation paths before opening any installed app data.
  for (const [k, v] of Object.entries(process.env))
    if (k.startsWith('KRILL_')) process.env[`PITTER_${k.slice('KRILL_'.length)}`] ??= v
  return process.env.PITTER_USER_DATA
}
