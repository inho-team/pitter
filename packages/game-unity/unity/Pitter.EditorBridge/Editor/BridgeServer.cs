using System;
using System.Collections.Concurrent;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using UnityEditor;
using UnityEngine;

namespace Pitter.EditorBridge
{
    [Serializable]
    internal class Command
    {
        public string command, root, file, scene, camera, before, after, revision;
        public int width, height, id;
        public string field, actor, objectName, shape, expected, color, track;
        public float time;
        public bool remove;
        public float[] from, to, finish;
    }

    [Serializable]
    internal class Response
    {
        public int id;
        public TransformEdit.Frame frame;
        public bool ok = true, compiling, failed, playing, changing;
        public string text, revision;
        public HierarchyReader.Node[] nodes;
        public ConsoleCollector.Entry[] entries;
        public AssetPatcher.Diff diff;
        public ScreenshotCapture.Image image;
    }

    [InitializeOnLoad]
    internal static class BridgeServer
    {
        const string Enabled = "Pitter.Bridge.Enabled";
        static readonly ConcurrentQueue<Action> Queue = new ConcurrentQueue<Action>();
        static TcpListener listener;
        static string descriptor;
        static CancellationTokenSource lifetime;

        static BridgeServer()
        {
            AssemblyReloadEvents.beforeAssemblyReload += Close;
            EditorApplication.quitting += Close;
            if (!Application.isBatchMode && SessionState.GetBool(Enabled, false))
                EditorApplication.delayCall += Start;
        }

        [MenuItem("Pitter/Bridge/Start")]
        static void Start()
        {
            if (listener != null || Application.isBatchMode) return;
            try
            {
                listener = new TcpListener(IPAddress.Loopback, 0);
                listener.Start(4);
                var token = BridgeFiles.Publish(((IPEndPoint)listener.LocalEndpoint).Port, out descriptor);
                lifetime = new CancellationTokenSource();
                var server = listener;
                var cancel = lifetime.Token;
                EditorApplication.update += Pump;
                ConsoleCollector.Start();
                SessionState.SetBool(Enabled, true);
                _ = Task.Run(() => Listen(server, token, cancel));
            }
            catch { Stop(); throw; }
        }

        [MenuItem("Pitter/Bridge/Stop")]
        static void Stop()
        {
            SessionState.SetBool(Enabled, false);
            Close();
        }

        static void Close()
        {
            lifetime?.Cancel();
            lifetime?.Dispose();
            lifetime = null;
            listener?.Stop();
            listener = null;
            EditorApplication.update -= Pump;
            TransformEdit.Clear();
            ConsoleCollector.Stop();
            while (Queue.TryDequeue(out _)) { }
            if (descriptor != null) BridgeFiles.Unpublish(descriptor);
            descriptor = null;
        }

        static void Pump()
        {
            if (Queue.TryDequeue(out var action)) action();
        }

        static async Task Listen(TcpListener server, string token, CancellationToken cancel)
        {
            while (!cancel.IsCancellationRequested)
            {
                try
                {
                    using (var client = await server.AcceptTcpClientAsync())
                    using (var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancel))
                    using (timeout.Token.Register(client.Close))
                    {
                        timeout.CancelAfter(12000);
                        await Handle(client.GetStream(), token, timeout.Token);
                    }
                }
                catch (Exception) when (cancel.IsCancellationRequested) { return; }
                catch (Exception) { /* Reject malformed or disconnected clients without logging secrets. */ }
            }
        }

        static async Task Handle(NetworkStream stream, string token, CancellationToken cancel)
        {
            var header = new byte[8192];
            var length = 0;
            while (length < header.Length)
            {
                if (await stream.ReadAsync(header, length, 1, cancel) != 1) return;
                length++;
                if (length >= 4 && header[length - 4] == 13 && header[length - 3] == 10 &&
                    header[length - 2] == 13 && header[length - 1] == 10) break;
            }
            var lines = Encoding.ASCII.GetString(header, 0, length).Split(new[] { "\r\n" }, StringSplitOptions.None);
            if (length == header.Length || lines[0] != "GET / HTTP/1.1" ||
                !lines.Contains("Authorization: Bearer " + token, StringComparer.Ordinal) ||
                !lines.Contains("Upgrade: websocket", StringComparer.OrdinalIgnoreCase) ||
                lines.Any(line => line.StartsWith("Origin:", StringComparison.OrdinalIgnoreCase))) return;
            var key = lines.Single(line => line.StartsWith("Sec-WebSocket-Key:", StringComparison.OrdinalIgnoreCase))
                .Substring("Sec-WebSocket-Key:".Length).Trim();
            if (Convert.FromBase64String(key).Length != 16) return;
            using (var sha = SHA1.Create())
            {
                var accept = Convert.ToBase64String(sha.ComputeHash(Encoding.ASCII.GetBytes(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")));
                var reply = Encoding.ASCII.GetBytes("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n");
                await stream.WriteAsync(reply, 0, reply.Length, cancel);
            }
            using (var socket = WebSocket.CreateFromStream(stream, true, null, Timeout.InfiniteTimeSpan))
            {
                var body = new byte[4 * 1024 * 1024];
                var count = 0;
                while (true)
                {
                    if (count == body.Length) return;
                    var part = await socket.ReceiveAsync(new ArraySegment<byte>(body, count, body.Length - count), cancel);
                    if (part.MessageType != WebSocketMessageType.Text) return;
                    count += part.Count;
                    if (part.EndOfMessage) break;
                }
                var json = new UTF8Encoding(false, true).GetString(body, 0, count);
                var pending = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
                using (cancel.Register(() => pending.TrySetCanceled()))
                {
                    Queue.Enqueue(() => {
                        if (cancel.IsCancellationRequested) return;
                        try { pending.TrySetResult(JsonUtility.ToJson(Dispatch(JsonUtility.FromJson<Command>(json)))); }
                        catch { pending.TrySetResult("{\"ok\":false}"); }
                    });
                    var bytes = Encoding.UTF8.GetBytes(await pending.Task);
                    await socket.SendAsync(new ArraySegment<byte>(bytes), WebSocketMessageType.Text, true, cancel);
                }
            }
        }

        static Response Dispatch(Command q)
        {
            if (q.root != BridgeFiles.Root) throw new InvalidOperationException();
            switch (q.command)
            {
                case "scene.preview": return SceneEdit.Run(q, false);
                case "scene.apply": return SceneEdit.Run(q, true);
                case "transform.preview": return new Response { frame = TransformEdit.Run(q, false) };
                case "transform.apply": return new Response { frame = TransformEdit.Run(q, true) };
                case "hierarchy.read": return new Response { nodes = HierarchyReader.Read(q.scene) };
                case "asset.read": return new Response { text = AssetPatcher.Read(q.file) };
                case "asset.patch": return new Response { diff = AssetPatcher.Apply(q) };
                case "console.poll": return new Response { entries = ConsoleCollector.Poll() };
                case "screenshot.capture": return new Response { image = ScreenshotCapture.Capture(q) };
                case "playmode.enter": return PlayModeController.Set(true);
                case "playmode.exit": return PlayModeController.Set(false);
                case "compile.status": return new Response {
                    compiling = EditorApplication.isCompiling, failed = EditorUtility.scriptCompilationFailed,
                    revision = SessionState.GetString(AssetPatcher.Completed, ""),
                    playing = EditorApplication.isPlaying,
                    changing = EditorApplication.isPlayingOrWillChangePlaymode != EditorApplication.isPlaying
                };
                default: throw new InvalidOperationException();
            }
        }
    }
}
