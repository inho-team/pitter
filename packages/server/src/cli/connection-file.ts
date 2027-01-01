import { execFile } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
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

/** PowerShell takes a few hundred milliseconds to start, so the caller's thread is not blocked for it. */
export async function createConnectionFile(path: string, input: string): Promise<void> {
  if (process.platform !== 'win32') {
    await writeFile(path, input, { mode: 0o600, flag: 'wx' })
    return
  }
  const powershell = join(
    process.env.SystemRoot ?? 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  )
  await new Promise<void>((done, fail) => {
    const child = execFile(
      powershell,
      ['-NoProfile', '-NonInteractive', '-Command', createPrivateFile],
      { env: { ...process.env, PITTER_CLI_PATH: path }, timeout: 10000, windowsHide: true },
      (error) => (error ? fail(error) : done()),
    )
    // If it ends without reading, the result above tells why.
    child.stdin?.on('error', () => {})
    child.stdin?.end(input)
  })
}
