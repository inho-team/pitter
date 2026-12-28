using System;
using System.Linq;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;
using Object = UnityEngine.Object;

namespace Pitter.EditorBridge
{
    internal static class SceneEdit
    {
        static readonly string Session = Guid.NewGuid().ToString("N");
        static string request;
        static Scene scene;
        static GameObject target;
        static double expires;

        internal static void Reset() { request = null; target = null; }

        static string Version(Object obj) => obj ? obj.GetInstanceID() + ":" + (obj is Transform ? 0 : EditorUtility.GetDirtyCount(obj)) : "-";

        static string Smoothness(Material mat) => mat.HasProperty("_Smoothness") ? "_Smoothness" : "_Glossiness";
        static bool HasFinish(Material mat) => mat.HasProperty("_Metallic") && mat.HasProperty(Smoothness(mat));

        internal static void Describe(GameObject go, HierarchyReader.Node node)
        {
            var renderer = go.GetComponent<Renderer>();
            var mat = renderer ? renderer.sharedMaterial : null;
            var animation = go.GetComponent<Animation>();
            var clip = animation ? animation.clip : null;
            node.tint = mat && (mat.HasProperty("_Color") || mat.HasProperty("_BaseColor"))
                ? "#" + ColorUtility.ToHtmlStringRGB(mat.color) : "";
            node.finish = mat && HasFinish(mat) ? new[] {mat.GetFloat("_Metallic"), mat.GetFloat(Smoothness(mat))} : Array.Empty<float>();
            node.keys = clip ? SceneKeys.Describe(clip) : Array.Empty<string>();
            var components = string.Join(",", go.GetComponents<Component>().Select(Version));
            node.stamp = Hash128.Compute(Session + go.scene.handle + ":" + Version(go) + ":" + components +
                ":" + go.transform.childCount + ":" + Version(mat) + ":" + Version(clip) + JsonUtility.ToJson(node)).ToString();
        }

        static GameObject Resolve(Command q, Scene active)
        {
            var go = EditorUtility.InstanceIDToObject(q.id) as GameObject;
            if (!go || go.scene != active || EditorUtility.IsPersistent(go) || go.name.Length > 512 ||
                (go.hideFlags & (HideFlags.NotEditable | HideFlags.DontSaveInEditor)) != 0 ||
                HierarchyReader.Describe(go.transform).stamp != q.expected) throw new InvalidOperationException();
            switch (q.field)
            {
                case "delete":
                    if (go.transform.childCount != 0 || PrefabUtility.IsPartOfPrefabInstance(go)) throw new InvalidOperationException();
                    break;
                case "material":
                    var renderer = go.GetComponent<Renderer>();
                    var mat = renderer ? renderer.sharedMaterial : null;
                    if (!mat || !(mat.HasProperty("_Color") || mat.HasProperty("_BaseColor")) ||
                        (q.finish != null && q.finish.Length > 0 && (q.finish.Length != 2 || !HasFinish(mat) ||
                        q.finish.Any(n => !(n >= 0 && n <= 1)))) ||
                        !ColorUtility.TryParseHtmlString(q.color, out _)) throw new InvalidOperationException();
                    break;
                case "animation": SceneKeys.Validate(go, q); break;
                default: throw new ArgumentException();
            }
            return go;
        }

        internal static Response Run(Command q, bool apply)
        {
            var active = SceneManager.GetActiveScene();
            if (!active.isLoaded || EditorApplication.isPlayingOrWillChangePlaymode || EditorApplication.isCompiling ||
                PrefabStageUtility.GetCurrentPrefabStage() != null || AnimationMode.InAnimationMode() ||
                string.IsNullOrEmpty(q.revision)) throw new InvalidOperationException();
            var create = q.field == "create";
            var go = create ? null : Resolve(q, active);
            var point = create ? TransformEdit.Vector(q.to) : go.transform.position;
            var destination = point;
            if (q.field == "animation" && q.track == "position" && !q.remove)
                destination = go.transform.parent ? go.transform.parent.TransformPoint(TransformEdit.Vector(q.to)) : TransformEdit.Vector(q.to);
            var name = create ? q.objectName : go.name;
            if (create && (string.IsNullOrWhiteSpace(name) || name.Length > 64 ||
                !new[] {"Empty","Sphere","Cube","Quad","Plane","Capsule","Cylinder"}.Contains(q.shape))) throw new ArgumentException();
            q.command = "";
            var signature = JsonUtility.ToJson(q);
            if (!apply)
            {
                TransformEdit.Mark(q, point, destination, false);
                target = go;
                scene = active;
                request = signature;
                expires = EditorApplication.timeSinceStartup + 12;
            }
            else
            {
                if (signature != request || scene != active || target != go || EditorApplication.timeSinceStartup > expires)
                    throw new InvalidOperationException();
                Reset();
                Undo.IncrementCurrentGroup();
                int group = Undo.GetCurrentGroup();
                string label = "Pitter " + q.actor + " " + q.field;
                Undo.SetCurrentGroupName(label);
                try
                {
                    switch (q.field)
                    {
                        case "create":
                            go = q.shape == "Empty" ? new GameObject() : GameObject.CreatePrimitive((PrimitiveType)Enum.Parse(typeof(PrimitiveType), q.shape));
                            go.name = name;
                            go.transform.position = point;
                            Undo.RegisterCreatedObjectUndo(go, label);
                            break;
                        case "delete": Undo.DestroyObjectImmediate(go); break;
                        case "material":
                            var renderer = go.GetComponent<Renderer>();
                            ColorUtility.TryParseHtmlString(q.color, out var color);
                            var copy = new Material(renderer.sharedMaterial) { name = "Pitter " + name, color = color };
                            if (q.finish != null && q.finish.Length == 2)
                            {
                                copy.SetFloat("_Metallic", q.finish[0]);
                                copy.SetFloat(Smoothness(copy), q.finish[1]);
                            }
                            Undo.RegisterCreatedObjectUndo(copy, label);
                            Undo.RegisterCompleteObjectUndo(renderer, label);
                            renderer.sharedMaterial = copy;
                            if (PrefabUtility.IsPartOfPrefabInstance(renderer)) PrefabUtility.RecordPrefabInstancePropertyModifications(renderer);
                            break;
                        case "animation": SceneKeys.Apply(go, q, label); break;
                    }
                    EditorSceneManager.MarkSceneDirty(active);
                    Undo.CollapseUndoOperations(group);
                }
                catch { Undo.RevertAllDownToGroup(group); throw; }
                TransformEdit.Mark(q, point, destination, true);
            }
            var frame = q.field == "animation" ? SceneKeys.Capture(go, q, destination) :
                TransformEdit.Capture(name, point, destination);
            return new Response {
                id = go ? go.GetInstanceID() : q.id,
                nodes = apply && go ? new[] {HierarchyReader.Describe(go.transform)} : Array.Empty<HierarchyReader.Node>(),
                frame = frame
            };
        }
    }
}
