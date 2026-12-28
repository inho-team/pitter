import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Create with a protected ACL before writing any bytes. Pass the connection over stdin.
const createPrivateFile = `
  $ErrorActionPreference = 'Stop'
  $user = [Security.Principal.WindowsIdentity]::GetCurrent().User
  $acl = [Security.AccessControl.FileSecurity]::new()
  $acl.SetAccessRuleProtection($true, $false)
  $acl.SetOwner($user)
  $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($user, 'FullControl', 'Allow'))
  $file = [IO.FileStream]::new($env:PITTER_CLI_PATH, [IO.FileMode]::CreateNew,
    [Security.AccessControl.FileSystemRights]::Write, [IO.FileShare]::None,
    4096, [IO.FileOptions]::None, $acl)
  try { [Console]::OpenStandardInput().CopyTo($file) } finally { $file.Dispose() }
`

export function createConnectionFile(path: string, input: string) {
  if (process.platform !== 'win32') {
    writeFileSync(path, input, { mode: 0o600, flag: 'wx' })
    return
  }
  const powershell = join(
    process.env.SystemRoot ?? 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  )
  execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', createPrivateFile], {
    env: { ...process.env, PITTER_CLI_PATH: path },
    input,
    timeout: 10000,
    windowsHide: true,
    stdio: 'pipe',
  })
}
