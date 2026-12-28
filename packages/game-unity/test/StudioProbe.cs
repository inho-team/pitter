using System;
using System.IO;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;

// Copied only into the disposable project used by the opt-in desktop test.
[InitializeOnLoad]
public static class StudioProbe
{
    const string Expiry = "Pitter.Test.Expiry";

    static StudioProbe()
    {
        EditorApplication.update += Finish;
    }

    public static void Open()
    {
        SessionState.SetFloat(Expiry, (float)EditorApplication.timeSinceStartup + 240);
        var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
        var camera = new GameObject("Studio Camera").AddComponent<Camera>();
        camera.tag = "MainCamera";
        camera.transform.position = new Vector3(0, 0, -5);
        camera.clearFlags = CameraClearFlags.SolidColor;
        camera.backgroundColor = new Color(0.14f, 0.21f, 0.31f);
        var light = new GameObject("Key Light").AddComponent<Light>();
        light.type = LightType.Directional;
        light.transform.rotation = Quaternion.Euler(30, 30, 0);
        var block = GameObject.CreatePrimitive(PrimitiveType.Cube);
        block.name = "Studio Block";
        block.transform.rotation = Quaternion.Euler(20, 30, 0);
        if (!EditorSceneManager.SaveScene(scene, "Assets/StudioProbe.unity"))
            throw new Exception("Could not save the probe scene.");
        if (!EditorApplication.ExecuteMenuItem("Pitter/Bridge/Start")) throw new Exception("Could not start the Studio bridge.");
    }

    static void Finish()
    {
        var expires = SessionState.GetFloat(Expiry, 0);
        if (expires <= 0) return;
        if (!File.Exists(Path.Combine(Application.dataPath, "../probe.done")) && EditorApplication.timeSinceStartup < expires) return;
        if (EditorApplication.isPlayingOrWillChangePlaymode) { EditorApplication.isPlaying = false; return; }
        SessionState.EraseFloat(Expiry);
        EditorApplication.ExecuteMenuItem("Pitter/Bridge/Stop");
        EditorApplication.Exit(0);
    }
}
