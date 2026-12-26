using System;
using System.IO;
using System.Linq;
using System.Text;
using UnityEditor;
using UnityEditor.Compilation;

namespace Pitter.EditorBridge
{
    [InitializeOnLoad]
    internal static class AssetPatcher
    {
        internal const string Completed = "Pitter.Compilation.Completed";
        const string Pending = "Pitter.Compilation.Pending";
        static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
        [Serializable] internal class Diff { public string path; public bool changed; }

        static AssetPatcher()
        {
            CompilationPipeline.compilationFinished += _ => {
                var revision = SessionState.GetString(Pending, "");
                if (revision.Length > 0) SessionState.SetString(Completed, revision);
                SessionState.EraseString(Pending);
            };
        }

        static string Resolve(string file)
        {
            if (!file.StartsWith("Assets/", StringComparison.Ordinal) || file.Contains("\\") ||
                file.Contains(":") || !new[] { ".cs", ".json", ".asmdef", ".txt" }.Contains(Path.GetExtension(file)))
                throw new IOException();
            var path = BridgeFiles.Root;
            foreach (var part in file.Split('/'))
            {
                if (part.Length == 0 || part.EndsWith(".") || part.EndsWith(" ")) throw new IOException();
                path = BridgeFiles.Check(Path.Combine(path, part));
            }
            if (new FileInfo(path).Length > 262144) throw new IOException();
            return path;
        }

        internal static string Read(string file) => Utf8.GetString(File.ReadAllBytes(Resolve(file)));

        internal static Diff Apply(Command q)
        {
            if (EditorApplication.isCompiling || EditorApplication.isPlayingOrWillChangePlaymode ||
                !Guid.TryParse(q.revision, out _) || Utf8.GetByteCount(q.after) > 262144 ||
                Read(q.file) != q.before) throw new InvalidOperationException();
            var diff = new Diff { path = q.file, changed = q.before != q.after };
            if (!diff.changed) return diff;
            var path = Resolve(q.file);
            var temp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
            using (var output = new FileStream(temp, FileMode.CreateNew, FileAccess.Write))
            {
                var bytes = Utf8.GetBytes(q.after);
                output.Write(bytes, 0, bytes.Length);
            }
            File.Replace(temp, path, null);
            var script = q.file.EndsWith(".cs") || q.file.EndsWith(".asmdef");
            if (script) SessionState.SetString(Pending, q.revision);
            EditorApplication.delayCall += () => {
                AssetDatabase.ImportAsset(q.file);
                if (script) CompilationPipeline.RequestScriptCompilation();
            };
            return diff;
        }
    }
}
