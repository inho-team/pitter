using System;
using System.Linq;
using UnityEditor;
using UnityEngine;

namespace Pitter.EditorBridge
{
    internal static class SceneKeys
    {
        const string ClipName = "Pitter Motion";
        static string Property(string track) => track == "position" ? "m_LocalPosition" :
            track == "rotation" ? "localEulerAnglesRaw" : track == "scale" ? "m_LocalScale" : throw new ArgumentException();

        static EditorCurveBinding Binding(string track, char axis) =>
            EditorCurveBinding.FloatCurve("", typeof(Transform), Property(track) + "." + axis);

        internal static string[] Describe(AnimationClip clip) =>
            AnimationUtility.GetCurveBindings(clip).Where(b => b.path == "" && b.type == typeof(Transform))
                .SelectMany(b => AnimationUtility.GetEditorCurve(clip,b).keys.Select(k =>
                    FormattableString.Invariant($"{b.propertyName} @ {k.time:R}s = {k.value:R}"))).Take(256).ToArray();

        internal static void Validate(GameObject go, Command q)
        {
            Property(q.track);
            if (!(q.time >= 0 && q.time <= 3600) || go.GetComponent<Animator>()) throw new InvalidOperationException();
            if (!q.remove) TransformEdit.Vector(q.to);
            var animation = go.GetComponent<Animation>();
            if (animation && (!animation.clip || animation.clip.name != ClipName ||
                EditorUtility.IsPersistent(animation.clip) || animation.GetClipCount() != 1)) throw new InvalidOperationException();
            if (q.remove && !animation) throw new InvalidOperationException();
        }

        internal static TransformEdit.Frame Capture(GameObject go, Command q, Vector3 destination)
        {
            var animation = go.GetComponent<Animation>();
            if (!animation || !animation.clip || !Camera.main)
                return TransformEdit.Capture(go.name, go.transform.position, destination);
            // Sample in the editor's temporary preview mode so the scene pose stays unchanged.
            AnimationMode.StartAnimationMode();
            try
            {
                AnimationMode.BeginSampling();
                try { AnimationMode.SampleAnimationClip(go, animation.clip, q.time); }
                finally { AnimationMode.EndSampling(); }
                return TransformEdit.Capture(go.name, go.transform.position, destination);
            }
            finally { AnimationMode.StopAnimationMode(); }
        }

        internal static void Apply(GameObject go, Command q, string label)
        {
            var animation = go.GetComponent<Animation>();
            if (!animation) animation = Undo.AddComponent<Animation>(go);
            // Duplicated objects can still share a scene-local clip.
            var previous = animation.clip;
            var clip = previous ? UnityEngine.Object.Instantiate(previous) :
                new AnimationClip { legacy = true, wrapMode = WrapMode.Loop };
            clip.name = ClipName;
            Undo.RegisterCreatedObjectUndo(clip, label);
            Undo.RegisterCompleteObjectUndo(animation, label);
            if (previous) animation.RemoveClip(previous);
            animation.AddClip(clip, ClipName);
            animation.clip = clip;
            animation.playAutomatically = true;
            var t = go.transform;
            var initial = q.track == "position" ? t.localPosition : q.track == "rotation" ? t.localEulerAngles : t.localScale;
            for (int i = 0; i < 3; i++)
            {
                var binding = Binding(q.track, "xyz"[i]);
                var curve = AnimationUtility.GetEditorCurve(clip, binding) ?? new AnimationCurve();
                var index = Array.FindIndex(curve.keys, k => Mathf.Abs(k.time - q.time) < 0.00001f);
                if (q.remove && index < 0) throw new InvalidOperationException();
                if (index >= 0) curve.RemoveKey(index);
                if (!q.remove)
                {
                    if (curve.length == 0 && q.time > 0 && index < 0) curve.AddKey(0, initial[i]);
                    if (curve.AddKey(new Keyframe(q.time, q.to[i])) < 0) throw new ArgumentException();
                }
                AnimationUtility.SetEditorCurve(clip, binding, curve.length == 0 ? null : curve);
            }
            EditorUtility.SetDirty(clip);
            if (PrefabUtility.IsPartOfPrefabInstance(animation)) PrefabUtility.RecordPrefabInstancePropertyModifications(animation);
        }
    }
}
