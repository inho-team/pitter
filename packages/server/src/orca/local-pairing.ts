import { windowsExecutable } from './windows-executable.js'
import { execFile } from 'node:child_process'

const missing = 'Install the Orca CLI or set PITTER_ORCA_CLI to its executable path.'

function orcaCli() {
  if (process.env.PITTER_ORCA_CLI) return process.env.PITTER_ORCA_CLI
  if (process.platform !== 'win32') return 'orca'
  const cli = windowsExecutable('orca')
  if (!cli) throw new Error(missing)
  return cli
}

/** Runs an orca command and returns its standard output. The output may contain a code, so do not echo CLI output or arguments. */
const orca = (args: string[], cli = orcaCli()): Promise<string> =>
  new Promise((resolve, reject) => {
    execFile(cli, args, { windowsHide: true, timeout: 30_000 }, (error, stdout) => {
      if (error)
        reject(new Error(error.code === 'ENOENT' ? missing : 'Check that Orca is running and try pairing again.'))
      else resolve(stdout)
    })
  })

async function pair(cli: string | undefined, ...more: string[]): Promise<{ code: string; deviceId?: string }> {
  const stdout = await orca(['pair', '--address', '127.0.0.1', ...more, '--json'], cli)
  // JSON error text can include what was being read (the code). Do not tell the reasons apart.
  const { result } = ((): { result?: { pairingUrl?: string; deviceId?: string } } => {
    try {
      return JSON.parse(stdout) ?? {}
    } catch {
      return {}
    }
  })()
  if (typeof result?.pairingUrl !== 'string' || !result.pairingUrl)
    throw new Error('Check that Orca is running and try pairing again.')
  return {
    code: result.pairingUrl,
    ...(typeof result.deviceId === 'string' && result.deviceId ? { deviceId: result.deviceId } : {}),
  }
}

/** Conformance runs need the device ID to revoke their temporary pairing. */
export const localPairing = (cli?: string) => pair(cli)

/**
 * Asks the orca app on this computer (same device) for a pairing code (design 5.1: pair over 127.0.0.1).
 * The code is used only in memory and never printed or recorded.
 */
export const localPairingCode = async (cli?: string): Promise<string> => (await localPairing(cli)).code

/** A code that also carries app control permission. If it cannot be saved, revoke it by deviceId. */
export async function localControlPairing(): Promise<{ code: string; deviceId: string }> {
  const { code, deviceId } = await pair(undefined, '--grant-desktop-control')
  if (!deviceId) throw new Error('The output of orca pair has no deviceId.')
  return { code, deviceId }
}

export const revokeLocalPairing = async (deviceId: string): Promise<void> => {
  await orca(['pair', 'revoke', deviceId])
}
