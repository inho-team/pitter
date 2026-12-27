using System;
using System.Collections.Generic;
using System.Linq;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace Pitter.EditorBridge
{
    internal static class HierarchyReader
    {
        [Serializable] internal class Node
        {
            public int id, parent;
            public string name, stamp, tint;
            public string[] keys;
            public float[] position, rotation, scale, finish;
            public string[] components;
        }

        internal static Node Describe(Transform t)
        {
            var node = new Node {
                id = t.gameObject.GetInstanceID(), parent = t.parent ? t.parent.gameObject.GetInstanceID() : 0,
                position = TransformEdit.Array(t.localPosition), rotation = TransformEdit.Array(t.localEulerAngles),
                scale = TransformEdit.Array(t.localScale), name = t.name,
                components = t.GetComponents<Component>().Select(c => c ? c.GetType().Name : "Missing").ToArray()
            };
            SceneEdit.Describe(t.gameObject, node);
            return node;
        }

        internal static Node[] Read(string path)
        {
            var scene = string.IsNullOrEmpty(path) ? SceneManager.GetActiveScene() : SceneManager.GetSceneByPath(path);
            if (!scene.isLoaded) throw new InvalidOperationException();
            var nodes = new List<Node>();
            foreach (var root in scene.GetRootGameObjects())
            foreach (var t in root.GetComponentsInChildren<Transform>(true))
            {
                if (nodes.Count == 10000) throw new InvalidOperationException();
                nodes.Add(Describe(t));
            }
            return nodes.ToArray();
        }
    }
}
