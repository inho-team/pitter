import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'

// Restart Manager accepts files only. Also check sharing on each directory,
// including the root, so a shell's working directory blocks cleanup.
const inspection = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;

public static class CheckoutUsage {
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
  static extern SafeFileHandle CreateFileW(string path, uint access, uint share,
    IntPtr security, uint disposition, uint flags, IntPtr template);

  [DllImport("rstrtmgr.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
  static extern uint RmStartSession(out uint session, uint flags, StringBuilder key);
  [DllImport("rstrtmgr.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
  static extern uint RmRegisterResources(uint session, uint count,
    [MarshalAs(UnmanagedType.LPArray, ArraySubType=UnmanagedType.LPWStr)] string[] files,
    uint apps, IntPtr processes, uint services, IntPtr names);
  [DllImport("rstrtmgr.dll")]
  static extern uint RmGetList(uint session, out uint needed, ref uint count, IntPtr apps, out uint reboot);
  [DllImport("rstrtmgr.dll")]
  static extern uint RmEndSession(uint session);

  static bool Inspect(string path, List<string> files) {
    FileAttributes attr = File.GetAttributes(path);
    if ((attr & (FileAttributes.ReparsePoint | FileAttributes.Offline)) != 0) return false;
    const uint genericRead = 0x80000000, openExisting = 3;
    const uint backupSemantics = 0x02000000, openReparsePoint = 0x00200000;
    using (var handle = CreateFileW(path, genericRead, 0, IntPtr.Zero,
        openExisting, backupSemantics | openReparsePoint, IntPtr.Zero)) {
      if (handle.IsInvalid) return false;
    }
    if ((attr & FileAttributes.Directory) == 0) {
      files.Add(path);
    } else {
      foreach (string child in Directory.GetFileSystemEntries(path))
        if (!Inspect(child, files)) return false;
    }
    return true;
  }

  public static bool Idle(string root) {
    if (!Directory.Exists(root) || new DriveInfo(root).DriveType != DriveType.Fixed) return false;
    var files = new List<string>();
    if (!Inspect(root, files) || files.Count == 0) return false;
    uint session;
    if (RmStartSession(out session, 0, new StringBuilder(33)) != 0) return false;
    bool idle = false;
    try {
      uint needed, count = 0, reboot;
      idle = RmRegisterResources(session, (uint)files.Count, files.ToArray(), 0, IntPtr.Zero, 0, IntPtr.Zero) == 0
          && RmGetList(session, out needed, ref count, IntPtr.Zero, out reboot) == 0
          && needed == 0 && count == 0 && reboot == 0;
    } finally {
      if (RmEndSession(session) != 0) idle = false;
    }
    return idle;
  }
}
'@
if ([CheckoutUsage]::Idle($env:PITTER_CHECKOUT)) { [Console]::Write('idle') }
`

async function inspect(path: string) {
  const system = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
  const exe = join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const command = Buffer.from(inspection, 'utf16le').toString('base64')
  return promisify(execFile)(exe, ['-NoProfile', '-NonInteractive', '-EncodedCommand', command], {
    cwd: system,
    env: { ...process.env, PITTER_CHECKOUT: path },
    windowsHide: true,
    timeout: 15000,
  })
}

export async function windowsInUse(
  path: string,
  probe: (path: string) => Promise<{ stdout: string; stderr: string }> = inspect,
) {
  try {
    const { stdout, stderr } = await probe(path)
    return stdout !== 'idle' || stderr !== ''
  } catch {
    return true
  }
}
