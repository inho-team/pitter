using System;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace Pitter.EditorBridge
{
    internal static class TransformEdit
    {
        [Serializable] internal class Frame
        {
            public string name, jpeg = "";
            public float[] point = new float[3], destination = new float[3];
        }

        static Command pending;
        static Transform target;
        static Matrix4x4 original;
        static Vector3 start, end;
        static double since;
        static bool applied;
        internal static float[] Array(Vector3 v) => new[] { v.x, v.y, v.z };

        internal static Vector3 Vector(float[] values)
        {
            if (values == null || values.Length != 3) throw new ArgumentException();
            foreach (var n in values) if (!(Mathf.Abs(n) <= 1000000)) throw new ArgumentException();
            return new Vector3(values[0], values[1], values[2]);
        }

        internal static Frame Run(Command q, bool apply)
        {
            if (EditorApplication.isPlayingOrWillChangePlaymode || EditorApplication.isCompiling ||
                PrefabStageUtility.GetCurrentPrefabStage() != null) throw new InvalidOperationException();
            var go = EditorUtility.InstanceIDToObject(q.id) as GameObject;
            if (!go || go.scene != SceneManager.GetActiveScene() || EditorUtility.IsPersistent(go) ||
                (go.hideFlags & HideFlags.NotEditable) != 0 || go.name.Length > 512) throw new InvalidOperationException();
            var t = go.transform;
            var value = q.field == "position" ? t.localPosition : q.field == "rotation" ? t.localEulerAngles :
                q.field == "scale" ? t.localScale : throw new ArgumentException();
            var next = Vector(q.to);
            if ((value - Vector(q.from)).sqrMagnitude > 1e-8f) throw new InvalidOperationException();
            if (!apply)
            {
                Clear();
                target = t;
                original = t.localToWorldMatrix;
                start = t.position;
                end = q.field != "position" ? start : t.parent ? t.parent.TransformPoint(next) : next;
                pending = q;
                applied = false;
                SceneView.duringSceneGui += Draw;
                EditorApplication.update += Tick;
            }
            else
            {
                if (applied || !target || t != target || pending.revision != q.revision ||
                    pending.field != q.field || !Vector(pending.to).Equals(next) || !original.Equals(t.localToWorldMatrix)
                    || EditorApplication.timeSinceStartup - since > 12) throw new InvalidOperationException();
                Undo.IncrementCurrentGroup();
                Undo.RecordObject(t, "Pitter " + q.actor + " " + q.field);
                if (q.field == "position") t.localPosition = next;
                else if (q.field == "rotation") t.localEulerAngles = next;
                else t.localScale = next;
                if (PrefabUtility.IsPartOfPrefabInstance(t)) PrefabUtility.RecordPrefabInstancePropertyModifications(t);
                EditorSceneManager.MarkSceneDirty(go.scene);
                applied = true;
            }
            since = EditorApplication.timeSinceStartup;
            return Capture(go.name, t.position, end);
        }

        internal static void Mark(Command q, Vector3 point, Vector3 destination, bool done)
        {
            Clear();
            pending = q;
            start = point;
            end = destination;
            since = EditorApplication.timeSinceStartup;
            applied = done;
            SceneView.duringSceneGui += Draw;
            EditorApplication.update += Tick;
        }

        internal static Frame Capture(string name, Vector3 point, Vector3 destination)
        {
            var frame = new Frame { name = name };
            var camera = Camera.main;
            if (camera)
            {
                try
                {
                    var width = Mathf.Clamp(Mathf.RoundToInt(360 * camera.aspect), 160, 800);
                    frame.point = Project(camera, point);
                    frame.destination = Project(camera, destination);
                    frame.jpeg = Convert.ToBase64String(ScreenshotCapture.Render(camera, width, 360, true));
                }
                catch (Exception) { frame.jpeg = ""; }
            }
            return frame;
        }

        static float[] Project(Camera camera, Vector3 world)
        {
            var p = camera.WorldToViewportPoint(world);
            return p.z > 0 && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1 ?
                new[] { p.x, 1 - p.y, 1f } : new float[3];
        }

        static void Draw(SceneView view)
        {
            if (pending == null || Event.current.type != EventType.Repaint) return;
            float fraction = applied ? 1 : Mathf.SmoothStep(0, 1, (float)(EditorApplication.timeSinceStartup - since) / 1.5f);
            var cursor = Vector3.Lerp(start, end, fraction);
            int hue = 0;
            foreach (var c in pending.actor) hue = (hue * 31 + c) % 360;
            var color = Color.HSVToRGB(hue / 360f, .6f, 1f);
            using (new Handles.DrawingScope(color))
            {
                if (start != end) Handles.DrawDottedLine(start, end, 4);
                Handles.DrawWireDisc(cursor, view.camera.transform.forward, HandleUtility.GetHandleSize(cursor) * .16f);
                var p = HandleUtility.WorldToGUIPoint(cursor);
                Handles.BeginGUI();
                Handles.DrawAAConvexPolygon(p, p + new Vector2(5, 17), p + new Vector2(9, 10), p + new Vector2(18, 8));
                var label = new GUIContent(pending.actor + " · " + pending.field + (applied ? " ✓" : " …"));
                var style = new GUIStyle(EditorStyles.boldLabel);
                style.normal.textColor = Color.black;
                style.alignment = TextAnchor.MiddleCenter;
                var width = style.CalcSize(label).x + 18;
                var box = new Rect(Mathf.Min(p.x + 12, view.position.width - width), p.y + 12, width, 23);
                EditorGUI.DrawRect(box, color);
                GUI.Label(box, label, style);
                Handles.EndGUI();
            }
        }
        static void Tick()
        {
            if (pending == null || EditorApplication.isPlayingOrWillChangePlaymode ||
                EditorApplication.timeSinceStartup - since > (applied ? 5 : 12)) Clear();
            else SceneView.RepaintAll();
        }
        internal static void Clear()
        {
            SceneView.duringSceneGui -= Draw;
            EditorApplication.update -= Tick;
            SceneEdit.Reset();
            target = null;
            pending = null;
            SceneView.RepaintAll();
        }
    }
}
