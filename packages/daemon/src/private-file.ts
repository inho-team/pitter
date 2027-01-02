import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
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

// Files and folders inside inherit these rules, existing ones included. Rules set directly on them stay,
// such as those that Chromium adds for its own sandbox.
const privateFolder = `
  $ErrorActionPreference = 'Stop'
  $sid = [Security.Principal.SecurityIdentifier]
  $keep = @([Security.Principal.WindowsIdentity]::GetCurrent().User, $sid::new('S-1-5-18'), $sid::new('S-1-5-32-544'))
  $folder = [IO.DirectoryInfo]::new($env:PITTER_PRIVATE_PATH)
  $now = $folder.GetAccessControl('Access').GetAccessRules($true, $true, $sid)
  if (-not ($now | Where-Object { $_.AccessControlType -eq 'Allow' -and $keep -notcontains $_.IdentityReference })) { return }
  $acl = [Security.AccessControl.DirectorySecurity]::new()
  $acl.SetAccessRuleProtection($true, $false)
  foreach ($who in $keep) {
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
      $who, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow'))
  }
  $folder.SetAccessControl($acl)
`

export function createPrivateToken(path: string, input: string) {
  if (process.platform !== 'win32') {
    writeFileSync(path, input, { mode: 0o600, flag: 'wx' })
    return
  }
  const { file, args, options } = command(path, false)
  execFileSync(file, args, { ...options, input, stdio: 'pipe' })
}

/** Runs each time the app connects to its terminals, so it must not block the screen while PowerShell starts. */
export async function restrictExistingToken(path: string): Promise<void> {
  const { file, args, options } = command(path, true)
  await promisify(execFile)(file, args, options)
}

/**
 * File modes do nothing on Windows, so a folder there is open to every account that its parent lets in.
 * Leaves the folder to this account, the system and administrators.
 */
export async function restrictFolder(path: string): Promise<void> {
  if (process.platform !== 'win32') return
  const { file, args, options } = command(path, false, privateFolder)
  await promisify(execFile)(file, args, { ...options, timeout: 30_000 })
}

function command(path: string, existing: boolean, script = createPrivateFile) {
  const powershell = join(
    process.env.SystemRoot ?? 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  )
  return {
    file: powershell,
    args: ['-NoProfile', '-NonInteractive', '-Command', script],
    options: {
      env: { ...process.env, PITTER_PRIVATE_PATH: path, PITTER_FIX_EXISTING: existing ? '1' : '0' },
      timeout: 10000,
      windowsHide: true,
    },
  }
}
