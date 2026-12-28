using System;
using System.IO;
using UnityEditor;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace Pitter.EditorBridge
{
    // These local menu actions do not start the bridge or publish a session descriptor.
    internal static class StudioExport
    {
        [Serializable] class Snapshot
        {
            public string scene;
            public bool playing;
            public HierarchyReader.Node[] nodes;
        }

        [MenuItem("Pitter/Studio/Export Scene")]
        static void ExportScene()
        {
            var snapshot = new Snapshot {
                scene = SceneManager.GetActiveScene().name,
                playing = EditorApplication.isPlaying,
                nodes = HierarchyReader.Read(null)
            };
            var dir = BridgeFiles.Folder(BridgeFiles.Root, "PitterArtifacts");
            var file = Path.Combine(dir, "scene-" + Guid.NewGuid().ToString("N") + ".json");
            using (var stream = new FileStream(file, FileMode.CreateNew, FileAccess.Write))
            using (var writer = new StreamWriter(stream))
                writer.Write(JsonUtility.ToJson(snapshot));
            EditorUtility.RevealInFinder(file);
        }

        [MenuItem("Pitter/Studio/Capture Main Camera")]
        static void Capture()
        {
            var image = ScreenshotCapture.Capture(new Command { width = 1920, height = 1080 });
            EditorUtility.RevealInFinder(Path.Combine(BridgeFiles.Root, image.path));
        }
    }
}
