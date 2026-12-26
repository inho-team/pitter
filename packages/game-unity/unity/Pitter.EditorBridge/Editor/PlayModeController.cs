using UnityEditor;
namespace Pitter.EditorBridge
{
    internal static class PlayModeController
    {
        internal static Response Set(bool play)
        {
            if (EditorApplication.isCompiling || (play && EditorUtility.scriptCompilationFailed))
                throw new System.InvalidOperationException();
            EditorApplication.delayCall += () => EditorApplication.isPlaying = play;
            return new Response();
        }
    }
}
