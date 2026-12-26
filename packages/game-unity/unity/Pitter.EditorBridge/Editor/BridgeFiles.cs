using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using UnityEngine;
#if UNITY_EDITOR_WIN
using System.Security.AccessControl;
using System.Security.Principal;
#endif

namespace Pitter.EditorBridge
{
    internal static class BridgeFiles
    {
        [Serializable] class Location { public int port, pid; public string token; }
        internal static string Root => Path.GetFullPath(Path.GetDirectoryName(Application.dataPath));

        internal static string Check(string path)
        {
            if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0) throw new IOException();
            return path;
        }

        internal static string Folder(string parent, string name)
        {
            var folder = Path.Combine(Check(parent), name);
            Directory.CreateDirectory(folder);
            return Check(folder);
        }

#if !UNITY_EDITOR_WIN
        [DllImport("libc", SetLastError = true)]
        static extern int chmod(string path, int mode);
#endif
        internal static string Publish(int port, out string descriptor)
        {
            descriptor = null;
            var folder = Folder(Path.Combine(Root, "Library"), "Pitter");
            var file = Path.Combine(folder, "bridge.json");
            var bytes = new byte[32];
            using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(bytes);
            var token = BitConverter.ToString(bytes).Replace("-", "").ToLowerInvariant();
            var content = JsonUtility.ToJson(new Location { port = port, pid = Process.GetCurrentProcess().Id, token = token });
            using (var stream = new FileStream(file, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
#if UNITY_EDITOR_WIN
                var acl = new FileSecurity();
                acl.SetAccessRuleProtection(true, false);
                acl.AddAccessRule(new FileSystemAccessRule(WindowsIdentity.GetCurrent().User, FileSystemRights.FullControl, AccessControlType.Allow));
                new FileInfo(file).SetAccessControl(acl);
#else
                if (chmod(file, 384) != 0) throw new IOException();
#endif
                var data = Encoding.UTF8.GetBytes(content);
                stream.Write(data, 0, data.Length);
            }
            descriptor = file;
            return token;
        }

        internal static void Unpublish(string path)
        {
            Check(Path.Combine(Root, "Library"));
            Check(Path.GetDirectoryName(path));
            if (File.Exists(path)) File.Delete(Check(path));
        }
    }
}
