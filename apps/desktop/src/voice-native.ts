import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

export type VoiceNative = {
  release(key: string): Promise<void>
  insert(text: string): Promise<boolean>
  close(): void
}
export function macVoice(file: string): VoiceNative {
  const native = createRequire(import.meta.url)(file) as {
    keyDown(code: number): boolean
    insertText(text: string): boolean
  }
  const keys = [0, 11, 8, 2, 14, 3, 5, 4, 34, 38, 40, 37, 46, 45, 31, 35, 12, 15, 1, 17, 32, 9, 13, 7, 16, 6]
  let closed = false
  return {
    async release(key) {
      const code = keys[key.charCodeAt(0) - 65]!
      while (!closed && native.keyDown(code)) await new Promise((resolve) => setTimeout(resolve, 12))
    },
    async insert(text) {
      return !closed && native.insertText(text)
    },
    close() {
      closed = true
    },
  }
}

// Only static code goes on the command line. Neither transcript nor key state is written to disk.
const script = String.raw`
$ErrorActionPreference='Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -ReferencedAssemblies UIAutomationClient,UIAutomationTypes,WindowsBase -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Windows.Automation;
public static class Voice {
 [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int key);
 [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
 [DllImport("user32.dll")] static extern uint SendInput(uint n, Input[] input, int size);
 // Windows desktop ships for x64. INPUT has a 32-byte union after the aligned type.
 [StructLayout(LayoutKind.Explicit, Size=40)] struct Input {
  [FieldOffset(0)] public uint type;
  [FieldOffset(10)] public ushort scan;
  [FieldOffset(12)] public uint flags;
 }
 public static bool Insert(string text, int ownPid) {
  var window=GetForegroundWindow();
  uint pid;
  if(GetWindowThreadProcessId(window,out pid)==0 || pid==ownPid || IntPtr.Size!=8) return false;
  var field=AutomationElement.FocusedElement;
  if(field==null || field.Current.ProcessId!=pid || !field.Current.IsEnabled ||
     !Object.Equals(field.GetCurrentPropertyValue(AutomationElement.IsPasswordProperty,true),false) ||
     (field.Current.ControlType!=ControlType.Edit && field.Current.ControlType!=ControlType.Document)) return false;
  object value;
  if(field.TryGetCurrentPattern(ValuePattern.Pattern,out value) && ((ValuePattern)value).Current.IsReadOnly) return false;
  var events=new Input[2*text.Length];
  for(int i=0;i<text.Length;i++){
   events[2*i]=new Input{type=1,scan=text[i],flags=4};
   events[2*i+1]=new Input{type=1,scan=text[i],flags=6};
  }
  for(int i=0;i<100 && (GetAsyncKeyState(17)<0 || GetAsyncKeyState(16)<0);i++) System.Threading.Thread.Sleep(10);
  if(GetAsyncKeyState(17)<0 || GetAsyncKeyState(16)<0) return false;
  if(GetForegroundWindow()!=window || !field.Current.HasKeyboardFocus || field.Current.IsPassword) return false;
  return SendInput((uint)events.Length,events,40)==events.Length;
 }
}
'@
[Console]::WriteLine('ready')
while(($line=[Console]::ReadLine()) -ne $null){
 try {
  if($line.StartsWith('k')){
   while([Voice]::GetAsyncKeyState([int]$line.Substring(1)) -lt 0){Start-Sleep -Milliseconds 12}
   [Console]::WriteLine('up')
  } else {
   $text=[Text.Encoding]::Unicode.GetString([Convert]::FromBase64String($line.Substring(1)))
   [Console]::WriteLine([Voice]::Insert($text,${process.pid}))
   $text=$null
  }
 } catch {[Console]::WriteLine('failed')}
 $line=$null
}
`

export async function windowsVoice(): Promise<VoiceNative> {
  const exe = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const child = spawn(
    exe,
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] },
  )
  const lines = createInterface({ input: child.stdout })
  let closed = false
  const pending: Array<(s: string) => void> = []
  const close = () => {
    if (closed) return
    closed = true
    for (const fn of pending.splice(0)) fn('failed')
    child.stdin.end()
    child.kill()
  }
  child.on('error', close)
  child.stdin.on('error', close)
  child.on('exit', close)
  lines.on('line', (line) => pending.shift()?.(line))
  const ask = (line?: string, timeout = 12000) =>
    new Promise<string>((resolve) => {
      if (closed) return resolve('failed')
      const timer = setTimeout(close, timeout)
      pending.push((result) => {
        clearTimeout(timer)
        resolve(result)
      })
      if (line) child.stdin.write(line + '\n')
    })
  if ((await ask()) !== 'ready') {
    close()
    throw new Error('Voice input unavailable')
  }
  return {
    async release(key) {
      if ((await ask('k' + key.charCodeAt(0), 600000)) !== 'up') throw new Error('Key unavailable')
    },
    async insert(text) {
      // Windows edit controls can interpret Unicode input such as Backspace as an editing command.
      if (/\p{Cc}/u.test(text)) return false
      return (await ask('t' + Buffer.from(text, 'utf16le').toString('base64'))) === 'True'
    },
    close,
  }
}
