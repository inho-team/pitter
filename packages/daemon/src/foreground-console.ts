// One helper can attach to each ConPTY in turn without changing the daemon's own console.
// stdin accepts only a numeric PID. Console APIs and CIM return data, never shell code.
export const consoleReader = String.raw`
$ErrorActionPreference = 'Stop'
$inputStream = [Console]::In
$outputStream = [Console]::Out
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class TerminalConsole {
  [DllImport("kernel32.dll")] static extern bool AttachConsole(uint pid);
  [DllImport("kernel32.dll")] static extern bool FreeConsole();
  [DllImport("kernel32.dll")] static extern uint GetConsoleProcessList([Out] uint[] buffer, uint size);
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CommandLineToArgvW(string line, out int size);
  [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr data);

  public static uint Current(uint root, uint self) {
    FreeConsole();
    if (!AttachConsole(root)) return 0;
    try {
      var ids = new uint[3];
      uint count = GetConsoleProcessList(ids, 3);
      if (count < 2 || count > 3 || Array.IndexOf(ids, root) < 0 || Array.IndexOf(ids, self) < 0) return 0;
      foreach (uint id in ids) if (id != 0 && id != self && id != root) return id;
      return root;
    } finally { FreeConsole(); }
  }

  public static string[] Args(string line) {
    int count;
    IntPtr ptr = CommandLineToArgvW(line, out count);
    if (ptr == IntPtr.Zero) return new string[0];
    try {
      string[] args = new string[count];
      for (int i = 0; i < count; i++) args[i] = Marshal.PtrToStringUni(Marshal.ReadIntPtr(ptr, i * IntPtr.Size));
      return args;
    } finally { LocalFree(ptr); }
  }
}
'@
while ($null -ne ($line = $inputStream.ReadLine())) {
  $result = 'null'
  try {
    $root = [uint32]$line
    $current = [TerminalConsole]::Current($root, $PID)
    if ($current -gt 0) {
      $record = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId=$current" -Property Name,CommandLine,ParentProcessId
      if ($record.CommandLine -and ($current -eq $root -or $record.ParentProcessId -eq $root) -and
          [TerminalConsole]::Current($root, $PID) -eq $current) {
        $data = @{ pid=$current; name=$record.Name; argv=[TerminalConsole]::Args($record.CommandLine) }
        $json = ConvertTo-Json -InputObject $data -Compress
        $result = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($json))
      }
    }
  } catch {}
  $outputStream.WriteLine($result)
  $outputStream.Flush()
}
`
