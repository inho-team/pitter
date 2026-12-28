import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Create with a protected ACL before writing any bytes. Pass the content over stdin.
const createPrivateFile = `
  $ErrorActionPreference = 'Stop'
  $user = [Security.Principal.WindowsIdentity]::GetCurrent().User
  $acl = [Security.AccessControl.FileSecurity]::new()
  $acl.SetAccessRuleProtection($true, $false)
  $acl.SetOwner($user)
  $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($user, 'FullControl', 'Allow'))
  if ($env:PITTER_FIX_EXISTING -eq '1') {
    $existing = [IO.FileInfo]::new($env:PITTER_PRIVATE_PATH)
    if (($existing.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'Invalid token path' }
    $existing.SetAccessControl($acl)
    return
  }
  $file = [IO.FileStream]::new($env:PITTER_PRIVATE_PATH, [IO.FileMode]::CreateNew,
    [Security.AccessControl.FileSystemRights]::Write, [IO.FileShare]::None,
    4096, [IO.FileOptions]::None, $acl)
  try { [Console]::OpenStandardInput().CopyTo($file) } finally { $file.Dispose() }
`

export function createPrivateToken(path: string, input: string) {
  if (process.platform !== 'win32') {
    writeFileSync(path, input, { mode: 0o600, flag: 'wx' })
    return
  }
  runWindows(path, input, false)
}

export function restrictExistingToken(path: string) {
  runWindows(path, '', true)
}

function runWindows(path: string, input: string, existing: boolean) {
  const powershell = join(
    process.env.SystemRoot ?? 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  )
  execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', createPrivateFile], {
    env: { ...process.env, PITTER_PRIVATE_PATH: path, PITTER_FIX_EXISTING: existing ? '1' : '0' },
    input,
    timeout: 10000,
    windowsHide: true,
    stdio: 'pipe',
  })
}
