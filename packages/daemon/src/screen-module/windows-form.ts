// Windows PowerShell ships with .NET Framework. The helper has a visible local consent
// window and stays in the interactive user's desktop. No elevated service is used.
export const windowsForm = String.raw`
$ErrorActionPreference='Stop'
Add-Type -ReferencedAssemblies System.Core,System.Windows.Forms,System.Drawing,System.Web.Extensions -TypeDefinition @'
using System;
using System.IO;
using System.Drawing;
using System.Drawing.Imaging;
using System.Windows.Forms;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;

public class PitterScreen : Form {
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern void mouse_event(int flags,int x,int y,int delta,UIntPtr extra);
  [DllImport("user32.dll")] static extern void keybd_event(byte key,byte scan,int flags,UIntPtr extra);
  [DllImport("user32.dll")] static extern uint SendInput(uint n,KeyInput[] inputs,int size);
  // INPUT is 40 bytes on Windows x64.
  [StructLayout(LayoutKind.Explicit,Size=40)]
  struct KeyInput {
    [FieldOffset(0)] public uint type;
    [FieldOffset(10)] public ushort scan;
    [FieldOffset(12)] public uint flags;
  }
  readonly HashSet<byte> held = new HashSet<byte>();
  readonly JavaScriptSerializer json = new JavaScriptSerializer();
  readonly Timer timer = new Timer { Interval=125 };
  int buttons;
  bool accepted,control,started,paused,ending;
  Rectangle bounds;
  public static void Run() {
    SetProcessDPIAware();
    Console.InputEncoding = new System.Text.UTF8Encoding(false);
    Application.Run(new PitterScreen());
  }
  PitterScreen() {
    Text = "Pitter - Screen sharing";
    TopMost = true;
    FormBorderStyle = FormBorderStyle.FixedDialog;
    MinimizeBox = MaximizeBox = false;
    StartPosition = FormStartPosition.CenterScreen;
    ClientSize = new Size(440,125);
    Controls.Add(new Label {Text="Allow paired Pitter clients to see your primary screen?\nControl also allows mouse and keyboard input.", Left=12,Top=12,Width=420,Height=50});
    var deny = Add("Cancel",12,Close);
    Add("View only",153,delegate { Allow(false); });
    Add("Allow control",294,delegate { Allow(true); });
    CancelButton = deny;
    Shown += delegate { Read(); };
    FormClosed += delegate { Release(); if(!ending) Console.WriteLine("stop"); };
    timer.Tick += delegate {
      if (!started || paused || !accepted) return;
      try { CaptureFrame(); } catch { Close(); }
    };
  }
  Button Add(string text,int left,Action click) {
    var button = new Button { Text=text,Left=left,Top=70,Width=130,Height=38 };
    button.Click += delegate { click(); };
    Controls.Add(button);
    return button;
  }
  void Allow(bool input) {
    accepted=true;
    control=input;
    Controls.Clear();
    ClientSize=new Size(270,46);
    var stop=Add(control?"Stop sharing and control":"Stop sharing",5,Close);
    stop.Top=4; stop.Width=260;
    CancelButton=stop;
    Location=new Point(0,0);
    ResizeScreen();
    timer.Start();
  }
  void ResizeScreen() {
    Release();
    bounds=Screen.PrimaryScreen.Bounds;
    Console.WriteLine("size "+bounds.Width+" "+bounds.Height+" "+(control?"1":"0"));
  }
  void CaptureFrame() {
    if (Screen.PrimaryScreen.Bounds!=bounds) ResizeScreen();
    using(var image=new Bitmap(bounds.Width,bounds.Height))
    using(var g=Graphics.FromImage(image))
    using(var bytes=new MemoryStream()) {
      g.CopyFromScreen(bounds.Location,Point.Empty,bounds.Size);
      var pos=Cursor.Position;
      Cursors.Default.Draw(g,new Rectangle(pos.X-bounds.X,pos.Y-bounds.Y,24,24));
      image.Save(bytes,ImageFormat.Jpeg);
      Console.WriteLine(Convert.ToBase64String(bytes.ToArray()));
    }
  }
  async void Read() {
    try {
      using(var reader=new StreamReader(Console.OpenStandardInput(),System.Text.Encoding.UTF8)) {
        while(!IsDisposed) {
          string line=await reader.ReadLineAsync();
          if (line==null || IsDisposed) break;
          var m=json.Deserialize<Dictionary<string,object>>(line);
          var type=(string)m["type"];
          if (type=="start") started=true;
          else if (type=="hold") paused=(bool)m["on"];
          else if (accepted && control) InputMessage(type,m);
          await System.Threading.Tasks.Task.Yield();
        }
      }
    } finally { ending=true; if(!IsDisposed) Close(); }
  }
  void SetButtons(int next) {
    if(((buttons^next)&1)!=0) mouse_event((next&1)!=0?2:4,0,0,0,UIntPtr.Zero);
    if(((buttons^next)&2)!=0) mouse_event((next&2)!=0?8:16,0,0,0,UIntPtr.Zero);
    buttons=next;
  }
  void Key(byte code,bool down) {
    if (down) held.Add(code); else if(!held.Remove(code)) return;
    int ext=(code>=33 && code<=46) || code==91 ? 1 : 0;
    keybd_event(code,0,ext|(down?0:2),UIntPtr.Zero);
  }
  void Release() {
    SetButtons(0);
    foreach(byte key in new List<byte>(held)) Key(key,false);
  }
  void InputMessage(string type,Dictionary<string,object> m) {
    if(type=="release") Release();
    if(type=="pointer") {
      Cursor.Position=new Point(bounds.X+(int)(Convert.ToDouble(m["x"])*(bounds.Width-1)),bounds.Y+(int)(Convert.ToDouble(m["y"])*(bounds.Height-1)));
      SetButtons((int)m["buttons"]);
    }
    if(type=="wheel") {
      mouse_event(2048,0,0,-Convert.ToInt32(m["dy"]),UIntPtr.Zero);
      mouse_event(4096,0,0,Convert.ToInt32(m["dx"]),UIntPtr.Zero);
    }
    if(type=="key") Key(Convert.ToByte(m["vk"]),(bool)m["down"]);
    if(type=="text") foreach(char c in (string)m["text"]) {
      var pair=new KeyInput[]{new KeyInput{type=1,scan=c,flags=4},new KeyInput{type=1,scan=c,flags=6}};
      SendInput(2,pair,40);
    }
  }
}
'@
[PitterScreen]::Run()
`
