import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'

// Files and folders inside inherit these rules, existing ones included. Rules set directly on them stay,
// such as those that Chromium adds for its own sandbox.
const restrict = `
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

/**
 * File modes do nothing on Windows, so a folder there is open to every account that its parent lets in.
 * Leaves the folder to this account, the system and administrators.
 */
export async function restrictFolder(path: string): Promise<void> {
  if (process.platform !== 'win32') return
  const system = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
  await promisify(execFile)(
    join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', restrict],
    { env: { ...process.env, PITTER_PRIVATE_PATH: path }, timeout: 30_000, windowsHide: true },
  )
}
