using System;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEngine;

namespace Pitter.EditorBridge
{
    public static class BatchEntry
    {
        [Serializable] class Request
        {
            public string target, outputPath;
            public string[] scenes;
            public bool development;
        }

        [Serializable] class Result
        {
            public string target;
            public bool ok;
            public long bytes;
        }

        public static void CompileCheck()
        {
            if (EditorUtility.scriptCompilationFailed || EditorApplication.isCompiling)
                throw new Exception("Compilation failed or is incomplete.");
        }

        static string Destination(string target)
        {
            switch (target)
            {
                case "StandaloneWindows64": return "Game.exe";
                case "StandaloneOSXUniversal": return "Game.app";
                case "Android": return EditorUserBuildSettings.buildAppBundle ? "Game.aab" : "Game.apk";
                case "WebGL": case "iOS": return "Game";
                default: throw new Exception("Unsupported target.");
            }
        }

        public static void Build()
        {
            CompileCheck();
            var args = Environment.GetCommandLineArgs();
            var index = Array.IndexOf(args, "-pitterBuildRequest");
            if (!Application.isBatchMode || index < 0) throw new Exception("Missing batch request.");
            var file = Path.GetFullPath(args[index + 1]);
            var root = Path.GetDirectoryName(Application.dataPath);
            var dir = Path.GetDirectoryName(file);
            if (Path.GetDirectoryName(dir) != Path.Combine(root, "PitterArtifacts") ||
                Path.GetFileName(file) != "request.json") throw new Exception("Invalid request path.");
            var r = JsonUtility.FromJson<Request>(File.ReadAllText(file));
            var output = Path.Combine(root, "Builds", r.target, Destination(r.target));
            if (r.outputPath != "Builds/" + r.target || Directory.GetFileSystemEntries(Path.GetDirectoryName(output)).Length != 0)
                throw new Exception("Invalid or occupied output.");
            var target = r.target == "StandaloneOSXUniversal" ? BuildTarget.StandaloneOSX : Enum.Parse<BuildTarget>(r.target);
            if (EditorUserBuildSettings.activeBuildTarget != target) throw new Exception("Wrong active target.");
            var scenes = r.scenes ?? EditorBuildSettings.scenes.Where(s => s.enabled).Select(s => s.path).ToArray();
            if (scenes.Any(s => !s.StartsWith("Assets/", StringComparison.Ordinal) || !s.EndsWith(".unity") ||
                s.Contains("..") || s.Contains("\\") || s.Contains(":"))) throw new Exception("Invalid scene.");
            var build = BuildPipeline.BuildPlayer(new BuildPlayerOptions {
                scenes = scenes, target = target, locationPathName = output,
                options = r.development ? BuildOptions.Development : BuildOptions.None
            });
            var result = new Result { target = r.target, ok = build.summary.result == BuildResult.Succeeded,
                bytes = (long)build.summary.totalSize };
            using (var stream = new FileStream(Path.Combine(dir, "result.json"), FileMode.CreateNew))
            using (var writer = new StreamWriter(stream)) writer.Write(JsonUtility.ToJson(result));
            if (!result.ok) throw new Exception("Build failed.");
        }
    }
}
