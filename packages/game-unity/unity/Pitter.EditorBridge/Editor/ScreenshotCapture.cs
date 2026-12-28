using System;
using System.IO;
using System.Linq;
using UnityEngine;

namespace Pitter.EditorBridge
{
    internal static class ScreenshotCapture
    {
        [Serializable] internal class Image
        {
            public int width, height;
            public long takenAt;
            public string path;
        }
        internal static Image Capture(Command q)
        {
            if (q.width < 1 || q.width > 4096 || q.height < 1 || q.height > 4096) throw new ArgumentException();
            var camera = string.IsNullOrEmpty(q.camera) ? Camera.main : Camera.allCameras.Single(c => c.name == q.camera);
            if (!camera) throw new InvalidOperationException();
            var png = Render(camera, q.width, q.height, false);
            var dir = BridgeFiles.Folder(BridgeFiles.Root, "PitterArtifacts");
            var file = "shot-" + Guid.NewGuid().ToString("N") + ".png";
            using (var stream = new FileStream(Path.Combine(dir, file), FileMode.CreateNew, FileAccess.Write))
                stream.Write(png, 0, png.Length);
            return new Image { path = "PitterArtifacts/" + file, width = q.width, height = q.height,
                takenAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() };
        }

        internal static byte[] Render(Camera camera, int width, int height, bool jpeg)
        {
            var previous = RenderTexture.active;
            var target = camera.targetTexture;
            var render = RenderTexture.GetTemporary(width, height, 24);
            Texture2D texture = null;
            try
            {
                camera.targetTexture = render;
                camera.Render();
                RenderTexture.active = render;
                texture = new Texture2D(width, height, TextureFormat.RGB24, false);
                texture.ReadPixels(new Rect(0, 0, width, height), 0, 0);
                texture.Apply();
                return jpeg ? texture.EncodeToJPG(78) : texture.EncodeToPNG();
            }
            finally
            {
                camera.targetTexture = target;
                RenderTexture.active = previous;
                RenderTexture.ReleaseTemporary(render);
                if (texture) UnityEngine.Object.DestroyImmediate(texture);
            }
        }
    }
}
