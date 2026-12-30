import { posixShells as availableShells, windowsShells } from '@pitter/daemon'
import { ShellChoice, type TerminalShellInfo } from '@pitter/protocol'
import type { DaemonConnection } from './daemon-connection.js'
import type { Store } from '../storage/store.js'
function readShellChoice(raw: unknown) {
  return ShellChoice.safeParse(typeof raw === 'string' ? { shell: raw } : raw).data
}
function localShellOptions() {
  const windows = process.platform === 'win32'
  return {
    windows,
    choices: windows ? [...windowsShells().keys()] : [],
    posixShells: windows ? [] : availableShells(),
  }
}
function remoteShellOptions(daemon: DaemonConnection) {
  const windows = daemon.platform === 'win32'
  const connected = daemon.state === 'connected'
  return {
    windows,
    choices: windows && connected ? daemon.windowsShells : [],
    posixShells: !windows && connected ? daemon.posixShells : [],
  }
}
export function terminalShell(store: Store, id: string, daemon?: DaemonConnection): TerminalShellInfo {
  const { windows, choices, posixShells } = daemon ? remoteShellOptions(daemon) : localShellOptions()
  const supportsWslDistro = (!daemon || daemon.supportsWslDistro) && choices.includes('wsl.exe')
  const raw = store.getSetting<unknown>('terminalShell.' + id, null)
  const saved = readShellChoice(raw)

  return {
    provider: 'daemon',
    windows,
    choices,
    shell: saved?.shell && choices.includes(saved.shell) ? saved.shell : null,
    ...(posixShells.length ? { posixShells } : {}),
    ...(saved?.posix && posixShells.includes(saved.posix.file) ? { posix: saved.posix } : {}),
    ...(supportsWslDistro ? { supportsWslDistro, wslDistro: saved?.wslDistro } : {}),
  }
}
