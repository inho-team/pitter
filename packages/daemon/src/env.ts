import { homedir } from 'node:os'
import { join } from 'node:path'

// The one place in this package that reads named environment variables. Values are read on each call, so a change made
// before the call counts. Code that hands the whole environment to a child process still uses process.env.
type Env = NodeJS.ProcessEnv

export const systemRoot = (env: Env = process.env) => env.SystemRoot ?? 'C:\\Windows'
export const programFiles = (env: Env = process.env) => env.ProgramFiles ?? 'C:\\Program Files'

/** The user's shell. An empty SHELL counts as unset. */
export const userShell = (env: Env = process.env) => env.SHELL || '/bin/sh'

/** The folder for app data that stays on this computer. An empty LOCALAPPDATA counts as unset, as in the pitter command. */
export function localData(env: Env = process.env, platform: NodeJS.Platform = process.platform, home = homedir()) {
  if (env.LOCALAPPDATA) return env.LOCALAPPDATA
  if (platform === 'win32') return join(home, 'AppData', 'Local')
  return join(home, platform === 'darwin' ? 'Library/Application Support' : '.local/share')
}

/** The logged-in Windows user as DOMAIN\name. */
export function windowsUser(env: Env = process.env) {
  const { USERDOMAIN, USERNAME } = env
  return USERDOMAIN && USERNAME ? `${USERDOMAIN}\\${USERNAME}` : undefined
}

/** How often to look at the foreground program (ms), as written. */
export const foregroundMs = (env: Env = process.env) => env.PITTER_FOREGROUND_MS
