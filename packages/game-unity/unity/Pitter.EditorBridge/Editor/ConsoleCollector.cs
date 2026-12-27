using System;
using System.Collections.Generic;
using UnityEngine;

namespace Pitter.EditorBridge
{
    internal static class ConsoleCollector
    {
        [Serializable] internal class Entry { public string level, message; public long at; }
        static readonly Queue<Entry> Entries = new Queue<Entry>();
        internal static void Start() => Application.logMessageReceived += Collect;
        internal static void Stop()
        {
            Application.logMessageReceived -= Collect;
            Entries.Clear();
        }
        internal static Entry[] Poll() => Entries.ToArray();

        static void Collect(string message, string stack, LogType type)
        {
            if (Entries.Count >= 500) Entries.Dequeue();
            Entries.Enqueue(new Entry {
                level = type == LogType.Log ? "log" : type == LogType.Warning ? "warning" : "error",
                message = message.Substring(0, Math.Min(4000, message.Length)),
                at = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
            });
        }
    }
}
