import { rm } from 'node:fs/promises'
import { ScreenHub } from '../src/screen-module/hub.js'
import { FakeLauncher } from './fake-helper.js'
import { testDir, waitFor } from './helpers.js'
import { execFileSync } from 'node:child_process'
import { test, expect } from 'vitest'
import { windowsKey } from '../src/screen-module/launcher-windows.js'
import { windowsForm } from '../src/screen-module/windows-form.js'
test('maps only supported keyboard codes', () => {
  expect(windowsKey('KeyA')).toBe(65)
  expect(windowsKey('F10')).toBe(121)
  expect(windowsKey('Lang1')).toBe(21)
  expect(windowsKey('constructor')).toBeUndefined()
  expect(windowsKey('KeyAB')).toBeUndefined()
})
test.skipIf(process.platform !== 'win32')(
  'the Windows screen window compiles without opening a desktop session',
  () => {
    const script = windowsForm.replace('[PitterScreen]::Run()', '[PitterScreen].FullName')
    const output = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      { encoding: 'utf8' },
    )
    expect(output.trim()).toBe('PitterScreen')
  },
)

test('Windows view-only sessions accept independent JPEG frames and reject input', async ({ onTestFinished }) => {
  const dir = testDir()
  const launcher = Object.assign(new FakeLauncher(dir), { localConsent: true })
  launcher.hello = { input: false }
  const hub = new ScreenHub({ dir, launcher, log: () => {} })
  // The daemon suite is concurrent. Only this viewer test owns the hub lifetime.
  onTestFinished(async () => {
    await hub.close()
    for (const h of launcher.helpers) h.quit()
    await rm(dir, { recursive: true, force: true })
  })
  await hub.listen()
  let frames = 0
  let control: boolean | undefined
  const view = hub.add({
    send: (data) => {
      if (data instanceof Uint8Array) frames++
      else if (data.state === 'live') control = data.canControl
    },
    close: () => {},
  })
  await waitFor(() => expect(launcher.helpers[0]?.count('start')).toBe(1))
  launcher.last.frames(1, 1)
  await waitFor(() => expect(frames).toBe(2))
  view.input({ type: 'pointer', x: 0.5, y: 0.5, buttons: 1, clicks: 1 })
  view.input({ type: 'ack', frames: 2 })
  expect(control).toBe(false)
  expect(launcher.last.count('pointer')).toBe(0)
  view.remove()
})

test.skipIf(process.platform !== 'win32')(
  'Windows emergency release clears held keys and buttons exactly once without native input',
  () => {
    // Compile only the state transitions. No Form, capture, user32 or native input APIs.
    const methods = windowsForm.match(/  void SetButtons\(int next\)[\s\S]*?(?=  void InputMessage\()/)?.[0]
    if (!methods || !methods.includes('void Release()')) throw new Error('Missing Windows release implementation')
    const source = `
using System;
using System.Collections.Generic;
public class HeldInput {
  int buttons;
  readonly HashSet<byte> held = new HashSet<byte>();
  readonly List<string> events = new List<string>();
  void mouse_event(int flags,int x,int y,int delta,UIntPtr extra) { events.Add("button " + flags); }
  void keybd_event(byte key,byte scan,int flags,UIntPtr extra) { events.Add("key " + key + " " + flags); }
  ${methods}
  public string[] Stop() {
    SetButtons(3);
    Key(16,true);
    Key(37,true);
    Key(16,true);
    events.Clear();
    Release();
    Release();
    if (held.Count != 0 || buttons != 0) throw new Exception("Input still held");
    return events.ToArray();
  }
}
`
    const script = `$ErrorActionPreference='Stop'\nAdd-Type -TypeDefinition @'\n${source}\n'@\n(New-Object HeldInput).Stop()`
    const events = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      { encoding: 'utf8', windowsHide: true },
    )
    expect(events.trim().split(/\r?\n/).sort()).toEqual(['button 16', 'button 4', 'key 16 2', 'key 37 3'])
  },
  15000,
)

test.skipIf(process.platform !== 'win32')(
  'Windows masks synthetic pixels before encoding and withholds unstable frames',
  () => {
    // Keep the production enumeration, matching and painting code. Stub only OS queries.
    const methods = windowsForm
      .match(/  public class Mask [\s\S]*?(?=  void CaptureFrame\()/)?.[0]
      ?.replace(/^  \[DllImport[^\n]+$/gm, '')
      .replace('System.Diagnostics.Process.GetProcessById(pid)', 'new ProcessStub(this)')
    if (!methods || /DllImport|CopyFromScreen|System\.Diagnostics|extern /.test(methods)) {
      throw new Error('Could not isolate Windows masking from the desktop')
    }
    expect(windowsForm).toMatch(
      /int count=PaintFrame\(g,delegate \{ g\.CopyFromScreen\([^;]+; \}\);[\s\S]*?image\.Save\(/,
    )
    const source = `
using System;
using System.Collections.Generic;
using System.Drawing;

public class MaskFixture {
  Rectangle bounds = new Rectangle(-100,50,96,64);
  string app = "Vault.Helper", title = "News";
  int scenario, pass;
  class ProcessStub : IDisposable {
    readonly MaskFixture fixture;
    public ProcessStub(MaskFixture f) { fixture=f; }
    public string ProcessName { get { return fixture.app; } }
    public void Dispose() {}
  }
  bool EnumWindows(Visitor visit,IntPtr unused) {
    pass++;
    if((scenario==1 && pass==1) || (scenario==2 && pass==2)) return false;
    if((scenario==3 && pass==1) || (scenario==4 && pass==2)) return true;
    return visit(new IntPtr(scenario==5 ? pass : 1),unused);
  }
  bool IsWindowVisible(IntPtr w) { return true; }
  bool IsIconic(IntPtr w) { return false; }
  uint GetWindowThreadProcessId(IntPtr w,out int pid) { pid=9; return 1; }
  int GetWindowText(IntPtr w,System.Text.StringBuilder text,int max) {
    string value = scenario==8 && pass==2 ? "Bank.*" : title;
    text.Append(value,0,Math.Min(value.Length,max-1));
    return text.Length;
  }
  bool GetWindowRect(IntPtr w,out Rect r) {
    int x=scenario==6 && pass==2 ? -59 : -60;
    r=new Rect {left=x,top=74,right=x+8,bottom=82};
    return scenario!=7;
  }
  ${methods}

  void Check(int change,string process,string caption,int expected) {
    scenario=change;
    pass=0;
    app=process;
    title=caption;
    using(var image=new Bitmap(bounds.Width,bounds.Height)) {
      using(var g=Graphics.FromImage(image)) {
        int count=PaintFrame(g,delegate {
          if(pass!=1) throw new Exception("Missing initial check");
          g.Clear(Color.Red);
        });
        if(pass!=2 || count!=(expected==0?0:1)) throw new Exception("Bad report "+change);
      }
      for(int y=0;y<image.Height;y++) for(int x=0;x<image.Width;x++) {
        bool covered=expected==2 || (expected==1 && x>=24 && x<64 && y>=8 && y<48);
        if(image.GetPixel(x,y).ToArgb()!=(covered?Color.Black:Color.Red).ToArgb())
          throw new Exception("Bad pixel "+change+" "+process+" "+x+","+y);
      }
    }
  }
  public string Verify() {
    masks=new Mask[] {new Mask {appId="VAULT.*"},new Mask {appId="Browser",title="Bank.*"}};
    Check(0,"Vault","",1);
    Check(0,"vAuLt.Helper","News",1);
    Check(0,"Vaulting","",0);
    Check(0,"Browser","Banking",0);
    Check(0,"BROWSER","My BANK.* page",1);
    Check(0,"Browser","",1);
    Check(0,"Browser",new string('x',4096),1);
    // Failed enumeration before/after, appearing/disappearing, replacement, movement, failed bounds.
    for(int change=1;change<=7;change++) Check(change,"Vault","",2);
    Check(8,"Browser","News",2);
    return "ok";
  }
}
`
    const script = `$ErrorActionPreference='Stop'\nAdd-Type -ReferencedAssemblies System.Drawing,System.Core -TypeDefinition @'\n${source}\n'@\n(New-Object MaskFixture).Verify()`
    const output = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      { encoding: 'utf8', windowsHide: true },
    )
    expect(output.trim()).toBe('ok')
  },
  15000,
)
