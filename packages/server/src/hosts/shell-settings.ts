import { posixShells as availableShells, windowsShells } from '@pitter/daemon'
import { ShellChoice, WindowsShell, type TerminalShellInfo } from '@pitter/protocol'
import type { HostConnectionLike } from '../orca/orca-deps.js'
import type { Store } from '../storage/store.js'
import { HostNotFound } from '../shared/errors.js'
import type { DaemonLinks } from './daemon-links.js'

function pairedOptions(
  id: string,
  state: HostConnectionLike['state'] | undefined,
  daemon: ReturnType<DaemonLinks['get']>,
  capabilities: readonly string[],
) {
  if (!state) throw new HostNotFound(id)
  const win = state.kind === 'connected' ? state.windows : undefined
  const current = WindowsShell.safeParse(win?.defaultShell)
  const windows = daemon?.terminals ? daemon.platform === 'win32' : !!win
  const choices = daemon?.terminals
    ? daemon.state === 'connected' && windows
      ? daemon.windowsShells
      : []
    : win &&
        capabilities.includes('terminal.create-shell-selection.v1') &&
        capabilities.includes('session-tabs.terminal-shell-choices.v1')
      ? WindowsShell.options.filter((k) => k !== 'git-bash' || win.gitBashAvailable !== false)
      : []
  const posixShells = daemon?.terminals && !windows && daemon.state === 'connected' ? daemon.posixShells : []
  return { daemon, current, windows, choices, posixShells }
}
function readShellChoice(raw: unknown) {
  return ShellChoice.safeParse(typeof raw === 'string' ? { shell: raw } : raw).data
}
function localShellOptions() {
  const windows = process.platform === 'win32'
  return {
    daemon: undefined,
    current: WindowsShell.safeParse(undefined),
    windows,
    choices: windows ? [...windowsShells().keys()] : [],
    posixShells: windows ? [] : availableShells(),
  }
}
export function terminalShell(
  store: Store,
  id: string,
  local: boolean,
  state: HostConnectionLike['state'] | undefined,
  link: ReturnType<DaemonLinks['get']>,
  capabilities: readonly string[],
): TerminalShellInfo {
  const { daemon, current, windows, choices, posixShells } = local
    ? localShellOptions()
    : pairedOptions(id, state, link, capabilities)
  const localDaemon = local || daemon?.terminals
  const supportsWslDistro = localDaemon && (local || daemon?.supportsWslDistro) && choices.includes('wsl.exe')
  const raw = store.getSetting<unknown>('terminalShell.' + id, null)
  const saved = readShellChoice(raw)

  return {
    provider: localDaemon ? 'daemon' : 'orca',
    windows,
    choices,
    shell: saved?.shell && choices.includes(saved.shell) ? saved.shell : null,
    ...(posixShells.length ? { posixShells } : {}),
    ...(saved?.posix && posixShells.includes(saved.posix.file) ? { posix: saved.posix } : {}),
    ...(supportsWslDistro ? { supportsWslDistro, wslDistro: saved?.wslDistro } : {}),
    ...(!localDaemon && current.success ? { current: current.data } : {}),
  }
}
